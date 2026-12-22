//! The backend of Litcius Data Analysis: a supervised computation worker and
//! operations on a research workspace. The contract is
//! `docs/architecture/analysis.md`.

mod datasets;
mod error;
mod jobs;
mod worker;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use litcius_workspace as ws;
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};

pub use error::{Code, Error, Result};
pub use worker::Runtime;

use error::{invalid, not_found};

pub const OPERATIONS: [&str; 21] = [
    "analysisRuntime",
    "analysisCancel",
    "analysisCreate",
    "analysisOpen",
    "analysisStatus",
    "analysisRecover",
    "analysisImportPreview",
    "analysisImport",
    "analysisPage",
    "analysisMetadata",
    "analysisSetMetadata",
    "analysisPipelineSchema",
    "analysisPipelineValidate",
    "analysisPipelineSave",
    "analysisPipelineGet",
    "analysisRunPipeline",
    "analysisDescribe",
    "analysisCorrelation",
    "analysisRegression",
    "analysisPublish",
    "analysisRegenerate",
];

/// Receives `analysisProgress`.
pub trait Events: Send + Sync {
    fn emit(&self, name: &'static str, payload: Value);
}

impl<F: Fn(&'static str, Value) + Send + Sync> Events for F {
    fn emit(&self, name: &'static str, payload: Value) {
        self(name, payload)
    }
}

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

pub(crate) fn args<T: DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|e| invalid(format!("invalid arguments: {e}")))
}

/// What a running operation needs to report and to notice a cancel.
pub(crate) struct Run {
    pub(crate) cancel: Arc<AtomicBool>,
    pub(crate) progress: Box<dyn Fn(&Value)>,
}

pub struct Analysis {
    pub(crate) worker: worker::Supervisor,
    events: Arc<dyn Events>,
    workspaces: Mutex<Vec<Arc<ws::Workspace>>>,
    running: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub(crate) datasets: Mutex<datasets::Cache>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InWorkspace {
    workspace_id: String,
}

#[derive(Deserialize)]
struct Folder {
    root: PathBuf,
    #[serde(default)]
    name: Option<String>,
}

impl Analysis {
    pub fn new(runtime: Runtime, events: Arc<dyn Events>) -> Self {
        Self {
            worker: worker::Supervisor::new(runtime),
            events,
            workspaces: Mutex::default(),
            running: Mutex::default(),
            datasets: Mutex::default(),
        }
    }

    /// Runs one operation. Calls block; run them off the UI thread. Any
    /// operation given a `requestId` can be stopped with `analysisCancel`.
    pub fn dispatch(&self, name: &str, value: Value) -> Result<Value> {
        if name == "analysisCancel" {
            let id = value["requestId"].as_str().unwrap_or_default();
            let flag = lock(&self.running).get(id).cloned();
            if let Some(flag) = &flag {
                flag.store(true, Ordering::SeqCst);
            }
            return Ok(json!({ "found": flag.is_some() }));
        }
        let request = value["requestId"].as_str().map(str::to_string);
        let cancel = Arc::new(AtomicBool::new(false));
        if let Some(id) = &request {
            let mut running = lock(&self.running);
            if running.contains_key(id) {
                return Err(invalid("a request with this id is still running"));
            }
            running.insert(id.clone(), cancel.clone());
        }
        let (events, id) = (self.events.clone(), request.clone());
        let run = Run {
            cancel,
            progress: Box::new(move |p: &Value| {
                events.emit(
                    "analysisProgress",
                    json!({ "requestId": id, "stage": p["stage"], "done": p["done"],
                            "total": p["total"] }),
                );
            }),
        };
        let result = self.route(name, value, &run);
        if let Some(id) = &request {
            lock(&self.running).remove(id);
        }
        result
    }

    fn route(&self, name: &str, value: Value, run: &Run) -> Result<Value> {
        match name {
            "analysisRuntime" => self.runtime(run),
            "analysisCreate" => self.create(args(value)?),
            "analysisOpen" => {
                let folder: Folder = args(value)?;
                self.opened(ws::Workspace::open(folder.root)?)
            }
            "analysisImportPreview" => self.import_preview(value, run),
            "analysisPipelineSchema" => self.call(run, "pipeline.schema", json!({})),
            "analysisPipelineValidate" => self.call(
                run,
                "pipeline.validate",
                json!({ "pipeline": value["pipeline"] }),
            ),
            _ if OPERATIONS.contains(&name) => {
                let id: InWorkspace = args(value.clone())?;
                let ws = self.workspace(&id.workspace_id)?;
                match name {
                    "analysisStatus" => self.status(&ws),
                    "analysisRecover" => self.recover(&ws, value["force"] == json!(true)),
                    "analysisImport" => self.import(&ws, args(value)?, run),
                    "analysisPage" => self.page(&ws, args(value)?, run),
                    "analysisMetadata" => self.metadata(&ws, args(value)?, run),
                    "analysisSetMetadata" => self.set_metadata(&ws, args(value)?, run),
                    "analysisPipelineSave" => self.save_pipeline(&ws, args(value)?, run),
                    "analysisPipelineGet" => self.pipeline(&ws, args(value)?),
                    "analysisRunPipeline" => self.run_pipeline(&ws, args(value)?, run),
                    "analysisDescribe" => self.explore(&ws, "analysis.describe", value, run),
                    "analysisCorrelation" => self.explore(&ws, "analysis.correlation", value, run),
                    "analysisRegression" => self.explore(&ws, "analysis.regression", value, run),
                    "analysisPublish" => self.publish(&ws, args(value)?, run),
                    "analysisRegenerate" => self.regenerate(&ws, args(value)?, run),
                    _ => Err(not_found(format!("unknown operation {name:?}"))),
                }
            }
            _ => Err(not_found(format!("unknown operation {name:?}"))),
        }
    }

    fn call(&self, run: &Run, method: &str, params: Value) -> Result<Value> {
        self.worker
            .session(&run.cancel, &*run.progress)?
            .call(method, params)
    }

    fn runtime(&self, run: &Run) -> Result<Value> {
        let python = self.worker.runtime.interpreter().ok();
        match self.worker.session(&run.cancel, &*run.progress) {
            Ok(session) => {
                let info = session.info();
                Ok(
                    json!({ "available": true, "python": python, "worker": info["worker"],
                           "libraries": info["libraries"] }),
                )
            }
            Err(e) if e.code == Code::ToolMissing => {
                Ok(json!({ "available": false, "python": python, "problem": e }))
            }
            Err(e) => Err(e),
        }
    }

    fn create(&self, folder: Folder) -> Result<Value> {
        if !folder.root.is_absolute() {
            return Err(invalid("root must be an absolute path"));
        }
        std::fs::create_dir_all(&folder.root)?;
        if ws::Workspace::open(&folder.root)?.is_initialized() {
            return Err(Error::new(
                Code::Exists,
                "this folder is already a workspace",
            ));
        }
        let config = ws::WorkspaceConfig {
            name: folder.name,
            ..Default::default()
        };
        let workspace = ws::Workspace::init(&folder.root, config)?;
        workspace.create_layout()?;
        self.opened(workspace)
    }

    /// Registers an opened workspace, replacing an earlier one of the folder.
    fn opened(&self, workspace: ws::Workspace) -> Result<Value> {
        let workspace = Arc::new(workspace);
        {
            let mut list = lock(&self.workspaces);
            match list.iter_mut().find(|w| w.root() == workspace.root()) {
                Some(slot) => *slot = workspace.clone(),
                None => list.push(workspace.clone()),
            }
        }
        self.status(&workspace)
    }

    fn workspace(&self, id: &str) -> Result<Arc<ws::Workspace>> {
        let index: Option<usize> = id.strip_prefix('w').and_then(|n| n.parse().ok());
        index
            .and_then(|i| lock(&self.workspaces).get(i).cloned())
            .ok_or_else(|| not_found("the workspace is not open"))
    }

    fn status(&self, workspace: &ws::Workspace) -> Result<Value> {
        let index = lock(&self.workspaces)
            .iter()
            .position(|w| w.root() == workspace.root());
        let report = workspace.status()?;
        let catalog = workspace.load()?;
        let artifacts: Vec<Value> = report
            .artifacts
            .iter()
            .filter_map(|(id, status)| {
                let m = &catalog.artifacts.get(id)?.value;
                Some(json!({
                    "artifactId": id, "type": m.artifact_type, "name": m.name, "path": m.path,
                    "state": status.state, "reasons": status.reasons,
                    "regenerable": jobs::recorded(m).is_some(),
                }))
            })
            .collect();
        let problems: Vec<Value> = report
            .problems
            .iter()
            .map(|p| json!({ "path": p.path, "artifact": p.artifact, "message": p.message }))
            .collect();
        Ok(json!({
            "workspaceId": index.map(|i| format!("w{i}")),
            "root": workspace.root(), "name": workspace.config().name,
            "initialized": workspace.is_initialized(), "readOnly": workspace.is_read_only(),
            "publicationPending": workspace.publication_pending()?,
            "artifacts": artifacts, "problems": problems,
        }))
    }

    fn recover(&self, workspace: &ws::Workspace, force: bool) -> Result<Value> {
        let recovered: Vec<Value> = workspace
            .recover(force)?
            .into_iter()
            .map(|r| match r {
                ws::Recovery::RolledBack(id) => json!({ "id": id, "outcome": "rolledBack" }),
                ws::Recovery::Completed(id) => json!({ "id": id, "outcome": "completed" }),
                ws::Recovery::Blocked(id, why) => {
                    json!({ "id": id, "outcome": "blocked", "message": why })
                }
            })
            .collect();
        Ok(json!({ "recovered": recovered, "status": self.status(workspace)? }))
    }
}
