//! The backend of Litcius Data Analysis: a supervised computation worker and
//! operations on a research workspace. The contract is
//! `docs/architecture/analysis.md`.

mod datasets;
mod error;
mod jobs;
mod reproduce;
mod settings;
mod tables;
mod worker;

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use litcius_workspace as ws;
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};

pub use error::{Code, Error, Result};
pub use worker::Runtime;

use error::{invalid, not_found};

pub const OPERATIONS: [&str; 45] = [
    "analysisRuntime",
    "analysisSetPython",
    "analysisRecent",
    "analysisRemoveRecent",
    "analysisCancel",
    "analysisCreate",
    "analysisOpen",
    "analysisStatus",
    "analysisRecover",
    "analysisImportPreview",
    "analysisImport",
    "analysisAcceptLarge",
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
    "analysisPublishPreview",
    "analysisFit",
    "analysisTest",
    "analysisPublishTable",
    "analysisTablePreview",
    "analysisPlotSchema",
    "analysisFigurePreview",
    "analysisPublishFigure",
    "analysisRead",
    "analysisRecorded",
    "analysisRegenerate",
    "analysisImpact",
    "analysisClaims",
    "analysisClaimCreate",
    "analysisClaimReanchor",
    "analysisClaimRemove",
    "analysisClaimReview",
    "analysisAudit",
    "analysisSnapshots",
    "analysisReproduce",
    "analysisValidate",
];

/// Operations that change nothing, for transports that keep replies to run a
/// repeated delivery only once.
pub const READ_ONLY: [&str; 21] = [
    "analysisStatus",
    "analysisRecent",
    "analysisPage",
    "analysisMetadata",
    "analysisPipelineSchema",
    "analysisPipelineGet",
    "analysisDescribe",
    "analysisCorrelation",
    "analysisPublishPreview",
    "analysisRead",
    "analysisFit",
    "analysisTest",
    "analysisTablePreview",
    "analysisPlotSchema",
    "analysisFigurePreview",
    "analysisImpact",
    "analysisClaims",
    "analysisAudit",
    "analysisRecorded",
    "analysisSnapshots",
    "analysisValidate",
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
    /// Where the chosen interpreter and the recent workspaces are kept.
    data_dir: Option<PathBuf>,
    /// Large tables the user confirmed, by content hash. Never read from a
    /// workspace.
    confirmed: Mutex<BTreeMap<String, u64>>,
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
            data_dir: None,
            confirmed: Mutex::default(),
        }
    }

    /// Remembers the chosen interpreter and recent workspaces in `dir`.
    pub fn with_data_dir(mut self, dir: impl Into<PathBuf>) -> Self {
        let dir = dir.into();
        self.worker.runtime.cache_dir = Some(dir.join("cache"));
        self.worker.choose(settings::python(&dir));
        self.confirmed = Mutex::new(settings::confirmed(&dir));
        self.data_dir = Some(dir);
        self
    }

    /// Cancels what is running and ends the worker.
    pub fn shutdown(&self) {
        for cancel in lock(&self.running).values() {
            cancel.store(true, Ordering::SeqCst);
        }
        self.worker.stop(Duration::from_secs(2));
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
            "analysisSetPython" => {
                self.set_python(&value)?;
                self.runtime(run)
            }
            "analysisRecent" => Ok(settings::recent(self.data_dir.as_deref())),
            "analysisRemoveRecent" => {
                let folder: Folder = args(value)?;
                settings::forget(self.data_dir.as_deref(), &folder.root)?;
                Ok(settings::recent(self.data_dir.as_deref()))
            }
            "analysisCreate" => self.create(args(value)?),
            "analysisOpen" => {
                let folder: Folder = args(value)?;
                self.opened(ws::Workspace::open(folder.root)?)
            }
            "analysisImportPreview" => self.import_preview(value, run),
            "analysisPipelineSchema" => self.call(run, "pipeline.schema", json!({})),
            "analysisPlotSchema" => self.call(run, "plot.schema", json!({})),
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
                    "analysisAcceptLarge" => self.accept_large(&ws, args(value)?),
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
                    "analysisPublishPreview" => self.preview_model(&ws, args(value)?, run),
                    "analysisFit" => self.explore(&ws, "analysis.fit", value, run),
                    "analysisTest" => self.explore(&ws, "analysis.test", value, run),
                    "analysisPublishTable" => self.publish_table(&ws, args(value)?, run),
                    "analysisTablePreview" => self.preview_table(&ws, args(value)?, run),
                    "analysisFigurePreview" => self.preview_figure(&ws, args(value)?, run),
                    "analysisPublishFigure" => self.publish_figure(&ws, args(value)?, run),
                    "analysisRead" => self.read(&ws, args(value)?),
                    "analysisRecorded" => self.recorded(&ws, args(value)?),
                    "analysisImpact" => Self::impact(&ws, "impact", &value),
                    "analysisClaims" => Self::impact(&ws, "claims", &value),
                    "analysisClaimCreate" => Self::impact(&ws, "claimCreate", &value),
                    "analysisClaimReanchor" => Self::impact(&ws, "claimReanchor", &value),
                    "analysisClaimRemove" => Self::impact(&ws, "claimRemove", &value),
                    "analysisClaimReview" => Self::impact(&ws, "claimReview", &value),
                    "analysisAudit" => Self::impact(&ws, "audit", &value),
                    "analysisSnapshots" => Ok(litcius_publish::run(&ws, "snapshots", &value)?),
                    "analysisValidate" => Ok(litcius_publish::run(&ws, "validate", &value)?),
                    "analysisReproduce" => self.reproduce(&ws, args(value)?, run),
                    "analysisRegenerate" => self.regenerate(&ws, args(value)?, run),
                    _ => Err(not_found(format!("unknown operation {name:?}"))),
                }
            }
            _ => Err(not_found(format!("unknown operation {name:?}"))),
        }
    }

    fn confirmed_cells(&self, hash: &str) -> Option<u64> {
        lock(&self.confirmed).get(hash).copied()
    }

    fn confirm(&self, hash: &str, cells: u64) -> Result<()> {
        let mut tables = lock(&self.confirmed);
        let known = tables.entry(hash.to_string()).or_default();
        *known = (*known).max(cells);
        match &self.data_dir {
            Some(dir) => settings::save_confirmed(dir, &tables),
            None => Ok(()),
        }
    }

    /// Change impact and claims, docs/architecture/impact.md.
    fn impact(workspace: &ws::Workspace, operation: &str, value: &Value) -> Result<Value> {
        Ok(litcius_impact::run(workspace, operation, value)?)
    }

    fn call(&self, run: &Run, method: &str, params: Value) -> Result<Value> {
        self.worker
            .session(&run.cancel, &*run.progress)?
            .call(method, params)
    }

    fn runtime(&self, run: &Run) -> Result<Value> {
        let found = self.worker.interpreter().ok();
        let python = found.as_ref().map(|(p, _)| p.clone());
        let source = found.map(|(_, bundled)| if bundled { "bundled" } else { "chosen" });
        match self.worker.session(&run.cancel, &*run.progress) {
            Ok(session) => {
                let info = session.info();
                Ok(json!({
                    "available": true, "python": python, "source": source,
                    "worker": info["worker"], "libraries": info["libraries"],
                }))
            }
            Err(e) if e.code == Code::ToolMissing => Ok(json!({
                "available": false, "python": python, "source": source, "problem": e,
            })),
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
        if let Some(dir) = &self.data_dir {
            // A list that cannot be written is no reason to fail to open.
            let name = workspace.config().name.clone();
            let _ = settings::remember(dir, workspace.root(), name);
        }
        self.status(&workspace)
    }

    fn set_python(&self, value: &Value) -> Result<()> {
        let python = match &value["path"] {
            Value::Null => None,
            Value::String(path) => Some(settings::interpreter(path)?),
            _ => return Err(invalid("invalid arguments: path")),
        };
        if let Some(dir) = &self.data_dir {
            settings::save_python(dir, python.as_deref())?;
        }
        self.worker.choose(python);
        self.worker.stop(Duration::ZERO);
        Ok(())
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
