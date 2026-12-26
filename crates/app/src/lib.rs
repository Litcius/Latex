//! The one place where the core and GitHub sync are put together. Both the
//! desktop shell and the development server go through [`App`].

mod doi;
#[cfg(feature = "test-endpoints")]
pub mod fake_zotero;
pub mod research;
mod zotero;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use litcius_core::{Code, Core, CoreError, CoreEvent, CoreOptions};
use litcius_github::{
    ErrorCode, GithubSync, MergeGuard, ProjectRoots, SyncError, SyncEvents, SyncStatus,
    TakeSnapshot,
};
pub use litcius_github::{KeyringStore, Token, TokenStore};
use serde_json::{json, Value};

/// How long closing a project waits for its last commit and push.
pub const CLOSE_WAIT: Duration = Duration::from_secs(5);

/// Operations whose replies [`App::dispatch_once`] does not keep.
const READ_ONLY: [&str; 12] = [
    "zoteroStatus",
    "zoteroSearch",
    "zoteroItems",
    "fsReadText",
    "fsReadBinary",
    "fsTree",
    "buildReadPdf",
    "buildReadAux",
    "renderSnippet",
    "searchProject",
    "snapshotReadFile",
    "recoveryList",
];

/// The normalised form of a link the operating system may be asked to open.
pub fn external_url(input: &str) -> Result<String, CoreError> {
    litcius_shell::external_url(input)
        .ok_or_else(|| CoreError::invalid_input("Only web and e-mail links can be opened"))
}
const SNAPSHOT_LABEL: &str = "Before merging changes from GitHub";

/// Receives every backend event (`fsChanged`, `buildOutput`, `syncChanged`).
pub trait Events: Send + Sync {
    fn emit(&self, name: &'static str, payload: Value);
}

impl<F: Fn(&'static str, Value) + Send + Sync> Events for F {
    fn emit(&self, name: &'static str, payload: Value) {
        self(name, payload)
    }
}

pub struct AppOptions {
    pub core: CoreOptions,
    pub tokens: Box<dyn TokenStore>,
    /// API and Git base URLs of a fake GitHub on this computer.
    #[cfg(feature = "test-endpoints")]
    pub github: Option<(String, String)>,
    /// Base URL of a fake DOI service on this computer.
    #[cfg(feature = "test-endpoints")]
    pub doi: Option<String>,
    /// Base URL of a fake Zotero on this computer.
    #[cfg(feature = "test-endpoints")]
    pub zotero: Option<String>,
}

impl AppOptions {
    pub fn new(core: CoreOptions) -> Self {
        Self {
            core,
            tokens: Box::new(KeyringStore::default()),
            #[cfg(feature = "test-endpoints")]
            github: None,
            #[cfg(feature = "test-endpoints")]
            doi: None,
            #[cfg(feature = "test-endpoints")]
            zotero: None,
        }
    }
}

struct Roots(Arc<Core>);

impl ProjectRoots for Roots {
    fn project_root(&self, project_id: &str) -> Option<PathBuf> {
        self.0.project_root(project_id)
    }
}

struct Guard {
    core: Arc<Core>,
    events: Arc<dyn Events>,
}

impl MergeGuard for Guard {
    fn guard_merge(
        &self,
        project_id: &str,
        _root: &Path,
        merge: &mut dyn FnMut(&mut TakeSnapshot<'_>),
    ) -> Result<(), String> {
        self.core
            .with_writes_locked(project_id, |snapshot| {
                merge(&mut || snapshot(SNAPSHOT_LABEL).map(drop).map_err(|e| e.message));
            })
            .map_err(|e| e.message)
    }

    fn files_changed(&self, project_id: &str, paths: &[String]) {
        forward(
            self.events.as_ref(),
            CoreEvent::FsChanged {
                project_id: project_id.to_owned(),
                paths: paths.to_vec(),
            },
        );
    }
}

struct Forward(Arc<dyn Events>);

impl SyncEvents for Forward {
    fn sync_changed(&self, status: &SyncStatus) {
        if let Ok(payload) = serde_json::to_value(status) {
            self.0.emit("syncChanged", payload);
        }
    }
}

fn forward(events: &dyn Events, event: CoreEvent) {
    events.emit(event.name(), event.payload());
}

fn convert(error: SyncError) -> CoreError {
    let code = match error.code {
        ErrorCode::NotFound => Code::NotFound,
        ErrorCode::Exists => Code::Exists,
        ErrorCode::Conflict => Code::Conflict,
        ErrorCode::InvalidPath => Code::InvalidPath,
        ErrorCode::NotTrusted => Code::NotTrusted,
        ErrorCode::InvalidInput => Code::InvalidInput,
        ErrorCode::ToolMissing => Code::ToolMissing,
        ErrorCode::Cancelled => Code::Cancelled,
        ErrorCode::Io => Code::Io,
    };
    let mut converted = CoreError::new(code, error.message);
    converted.detail = error.detail;
    converted
}

/// Operations that change files without the UI reporting a save.
fn changes_files(name: &str, args: &Value) -> bool {
    match name {
        "fsCreateDir" | "fsRename" | "fsDelete" | "fsDuplicate" | "fsWriteBinary"
        | "fsExtractZip" | "snapshotRestore" | "projectSetConfig" => true,
        // A new file; edits are reported through `syncNotifySaved`.
        "fsWriteText" => args["baseRev"].is_null(),
        _ => false,
    }
}

pub struct App {
    core: Arc<Core>,
    sync: GithubSync,
    doi: doi::Doi,
    zotero: zotero::Zotero,
    once: litcius_shell::Once<CoreError>,
    research: research::Research,
    closed: AtomicBool,
}

impl App {
    pub fn new(options: AppOptions, events: Arc<dyn Events>) -> Result<Self, CoreError> {
        let state_dir = options.core.data_dir.join("github");
        let sink = events.clone();
        let core = Arc::new(Core::new(
            options.core,
            Arc::new(move |event| forward(sink.as_ref(), event)),
        ));
        let access = state_dir.with_file_name("research-access.json");
        let research = research::Research::new(core.clone(), events.clone(), access);
        let mut sync = litcius_github::Options::new(
            state_dir,
            Arc::new(Roots(core.clone())),
            Arc::new(Guard {
                core: core.clone(),
                events: events.clone(),
            }),
            Arc::new(Forward(events)),
        );
        sync.tokens = options.tokens;
        #[cfg(feature = "test-endpoints")]
        let sync = match options.github {
            Some((api, git)) => {
                GithubSync::with_local_endpoints(sync, &api, &git).map_err(convert)?
            }
            None => GithubSync::new(sync),
        };
        #[cfg(not(feature = "test-endpoints"))]
        let sync = GithubSync::new(sync);
        #[cfg(feature = "test-endpoints")]
        let doi = match options.doi {
            Some(service) => doi::Doi::local(&service)?,
            None => doi::Doi::default(),
        };
        #[cfg(not(feature = "test-endpoints"))]
        let doi = doi::Doi::default();
        #[cfg(feature = "test-endpoints")]
        let zotero = match options.zotero {
            Some(service) => zotero::Zotero::local(&service)?,
            None => zotero::Zotero::default(),
        };
        #[cfg(not(feature = "test-endpoints"))]
        let zotero = zotero::Zotero::default();
        Ok(Self {
            zotero,
            core,
            sync,
            doi,
            once: litcius_shell::Once::new(&READ_ONLY, || {
                CoreError::new(Code::Io, "operation failed unexpectedly")
            }),
            research,
            closed: AtomicBool::new(false),
        })
    }

    /// [`App::dispatch`] for a transport that may deliver a request twice: with
    /// the same `request_id` it runs once and both get the same reply.
    pub fn dispatch_once(
        &self,
        request_id: Option<&str>,
        name: &str,
        args: Value,
    ) -> Result<Value, CoreError> {
        match request_id {
            Some(id) => self.once.run(id, name, || self.dispatch(name, args)),
            None => self.dispatch(name, args),
        }
    }

    /// Runs one contract operation. Blocks; call it off the UI thread.
    pub fn dispatch(&self, name: &str, args: Value) -> Result<Value, CoreError> {
        if litcius_github::OPERATIONS.contains(&name) {
            return match self.sync.dispatch(name, args) {
                Some(result) => result.map_err(convert),
                None => Err(CoreError::not_found(format!("unknown operation {name:?}"))),
            };
        }
        if research::OPERATIONS.contains(&name) {
            return self.research.dispatch(name, args);
        }
        if zotero::OPERATIONS.contains(&name) {
            return self.zotero.dispatch(name, args);
        }
        // Here rather than in the core, which never uses the network.
        if name == "referenceLookupDoi" {
            let input = args["doi"]
                .as_str()
                .ok_or_else(|| CoreError::invalid_input("doi is missing"))?;
            return Ok(json!({ "bibtex": self.doi.lookup(input)? }));
        }
        let project = args["projectId"].as_str().map(str::to_owned);
        if let (Some(id), "projectClose") = (&project, name) {
            // Closing must succeed even when sync cannot finish.
            let _ = self.sync.flush(id, CLOSE_WAIT);
        }
        let changed = changes_files(name, &args);
        let value = self.core.dispatch(name, args)?;
        match name {
            "projectOpen" | "projectCreate" | "projectImportZip" => {
                if let Some(id) = value["id"].as_str() {
                    let _ = self.sync.resume(id);
                }
            }
            _ => {
                if let (true, Some(id)) = (changed, project) {
                    let _ = self.sync.dispatch(
                        "syncNotifySaved",
                        json!({ "projectId": id, "manual": false }),
                    );
                }
            }
        }
        Ok(value)
    }

    /// Stops compilers, then commits and pushes what is pending for at most
    /// `wait`. Safe to call more than once.
    pub fn shutdown(&self, wait: Duration) {
        if !self.closed.swap(true, Ordering::SeqCst) {
            self.core.shutdown();
            self.sync.shutdown(wait);
        }
    }
}
