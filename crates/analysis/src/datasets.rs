//! Raw datasets, their metadata and pipelines: the source files of a workspace,
//! and reading datasets into the worker.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

use litcius_workspace::{self as ws, Document};
use serde::Deserialize;
use serde_json::{json, Map, Value};

use crate::error::{conflict, invalid, not_found, Code, Error, Result};
use crate::worker::Session;
use crate::{lock, Analysis, Run};

const MAX_DATA: u64 = 256 << 20;
/// The most cells a user can confirm (docs/architecture/worker-protocol.md).
const HARD_MAX_CELLS: u64 = 10_000_000;
const MAX_JSON: u64 = 4 << 20;
/// Datasets kept open in the worker between requests.
const KEPT: usize = 4;
pub(crate) const METADATA_TYPE: &str = "datasetMetadata";

/// Datasets already open in the worker, newest last.
#[derive(Default)]
pub(crate) struct Cache(Vec<Open>);

struct Open {
    key: String,
    serial: u64,
    id: String,
    info: Value,
}

pub(crate) fn metadata_id(dataset: &str) -> String {
    format!("{dataset}-metadata")
}

pub(crate) fn join(dir: &str, name: &str) -> String {
    match dir {
        "." => name.into(),
        dir => format!("{dir}/{name}"),
    }
}

pub(crate) fn writable(workspace: &ws::Workspace) -> Result<()> {
    if !workspace.is_initialized() || workspace.is_read_only() {
        return Err(conflict("this workspace is read-only"));
    }
    Ok(())
}

pub(crate) fn manifest(catalog: &ws::Catalog, id: &str) -> Result<ws::Manifest> {
    catalog
        .artifacts
        .get(id)
        .map(|m| m.value.clone())
        .ok_or_else(|| not_found(format!("no artifact {id:?}")))
}

fn read_limited(path: &Path, max: u64) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    let file = std::fs::File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(invalid(format!("{path:?} is not a file")));
    }
    file.take(max + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > max {
        return Err(invalid(format!("{path:?} is too large")));
    }
    Ok(bytes)
}

pub(crate) fn read_artifact(workspace: &ws::Workspace, rel: &str) -> Result<Vec<u8>> {
    read_limited(&workspace.resolve(rel)?, MAX_JSON)
}

/// Writes a source file in one step; an existing one is replaced only if
/// `replace` is set.
fn write_file(workspace: &ws::Workspace, rel: &str, bytes: &[u8], replace: bool) -> Result<()> {
    static SERIAL: AtomicUsize = AtomicUsize::new(0);
    ws::check_relative(rel)?;
    let path = workspace.resolve(rel)?;
    let link = std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink());
    if link {
        return Err(Error::new(Code::InvalidPath, format!("{rel} is a link")));
    }
    let dir = path.parent().ok_or_else(|| invalid("no folder"))?;
    std::fs::create_dir_all(dir)?;
    let temp = dir.join(format!(
        ".litcius-tmp-{}-{}",
        std::process::id(),
        SERIAL.fetch_add(1, Ordering::SeqCst)
    ));
    let written = (|| -> std::io::Result<()> {
        let mut file = std::fs::File::options()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        if !replace && std::fs::symlink_metadata(&path).is_ok() {
            return Err(std::io::ErrorKind::AlreadyExists.into());
        }
        std::fs::rename(&temp, &path)
    })();
    let _ = std::fs::remove_file(&temp);
    Ok(written?)
}

/// Saves a source artifact (a file the user authors) and its manifest.
fn save_source(
    workspace: &ws::Workspace,
    mut manifest: ws::Manifest,
    bytes: &[u8],
    name: Option<String>,
) -> Result<ws::Manifest> {
    writable(workspace)?;
    let found = workspace.manifest(&manifest.artifact_id)?;
    if let Some(found) = &found {
        let old = &found.value;
        if old.artifact_type != manifest.artifact_type {
            return Err(conflict(format!(
                "{} is a {}",
                old.artifact_id, old.artifact_type
            )));
        }
        if old.frozen == Some(true) {
            return Err(conflict(format!("{} is frozen", old.artifact_id)));
        }
        let path = manifest.path.clone();
        manifest = old.clone();
        manifest.path = path;
    }
    let catalog = workspace.load()?;
    let taken = catalog.artifacts.iter().any(|(id, m)| {
        *id != manifest.artifact_id && ws::fold(&m.value.path) == ws::fold(&manifest.path)
    });
    if taken {
        return Err(conflict(format!(
            "{} belongs to another artifact",
            manifest.path
        )));
    }
    manifest.name = name.or(manifest.name);
    manifest.content_hash = Some(ws::hash_bytes(bytes));
    let current = workspace.hash_file(&manifest.path)?;
    if current != manifest.content_hash {
        let ours = found
            .as_ref()
            .is_some_and(|f| f.value.path == manifest.path);
        if current.is_some() && !ours {
            return Err(conflict(format!(
                "{} exists and is not this artifact",
                manifest.path
            )));
        }
        write_file(workspace, &manifest.path, bytes, ours)?;
    }
    workspace.save_manifest(&manifest, found.as_ref().map(|f| &f.revision))?;
    Ok(manifest)
}

/// The first free `data/raw/<stem>[.vN].<ext>`, or one already holding `hash`.
fn raw_place(workspace: &ws::Workspace, source: &Path, id: &str, hash: &str) -> Result<String> {
    let dir = workspace.config().directories.raw_data.clone();
    let given = source.file_name().and_then(|n| n.to_str()).unwrap_or(id);
    let given = match ws::check_name(given) {
        Ok(()) if workspace.resolve(&join(&dir, given)).is_ok() => given,
        _ => id,
    };
    let (stem, ext) = match given.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem, format!(".{ext}")),
        _ => (given, String::new()),
    };
    for n in 1..1000 {
        let name = match n {
            1 => format!("{stem}{ext}"),
            n => format!("{stem}.v{n}{ext}"),
        };
        let rel = join(&dir, &name);
        match workspace.hash_file(&rel) {
            Ok(None) => return Ok(rel),
            Ok(Some(there)) if there == hash => return Ok(rel),
            Ok(Some(_)) | Err(_) => {}
        }
    }
    Err(conflict("there are too many files of this name"))
}

/// `path` relative to the workspace root, if it is inside.
fn inside(workspace: &ws::Workspace, path: &Path) -> Result<String> {
    let real = std::fs::canonicalize(path)?;
    let parts: Option<Vec<&str>> = real
        .strip_prefix(workspace.root())
        .ok()
        .map(|rest| rest.iter().map(|p| p.to_str()).collect())
        .unwrap_or(None);
    let rel = parts
        .ok_or_else(|| invalid("only a file inside the workspace can be registered in place"))?
        .join("/");
    ws::check_relative(&rel)?;
    if rel
        .split('/')
        .any(|p| [".git", ".litcius"].contains(&ws::fold(p).as_str()))
    {
        return Err(Error::new(Code::InvalidPath, "that folder is reserved"));
    }
    Ok(rel)
}

fn metadata_hash(
    workspace: &ws::Workspace,
    catalog: &ws::Catalog,
    dataset: &str,
) -> Result<Option<String>> {
    Ok(match catalog.artifacts.get(&metadata_id(dataset)) {
        Some(m) => workspace.hash_file(&m.value.path)?,
        None => None,
    })
}

/// The manifest and bytes of a raw dataset's metadata document.
fn metadata_document(
    workspace: &ws::Workspace,
    dataset: &str,
    data_path: &str,
    document: &Value,
) -> Result<(ws::Manifest, Vec<u8>)> {
    let id = metadata_id(dataset);
    let bytes = ws::canonical(document);
    ws::DatasetMetadata::from_json(&bytes)?;
    let mut manifest = match workspace.manifest(&id)? {
        Some(found) if found.value.artifact_type != METADATA_TYPE => {
            return Err(conflict(format!("{id} is a {}", found.value.artifact_type)));
        }
        Some(found) if found.value.frozen == Some(true) => {
            return Err(conflict(format!("{id} is frozen")));
        }
        Some(found) => found.value,
        None => {
            let dir = &workspace.config().directories.metadata;
            let file = data_path.rsplit('/').next().unwrap_or(data_path);
            let stem = file.rsplit_once('.').map_or(file, |(s, _)| s);
            let preferred = join(dir, &format!("{stem}.json"));
            let path = match workspace.hash_file(&preferred) {
                Ok(None) => preferred,
                _ => join(dir, &format!("{dataset}.json")),
            };
            if workspace.hash_file(&path)?.is_some() {
                return Err(conflict(format!("{path} exists and is not this artifact")));
            }
            ws::Manifest::new(&id, METADATA_TYPE, &path)
        }
    };
    manifest.content_hash = Some(ws::hash_bytes(&bytes));
    Ok((manifest, bytes))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Accept {
    artifact_id: String,
    accept_cells: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Import {
    path: PathBuf,
    artifact_id: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    options: Option<Map<String, Value>>,
    #[serde(default)]
    metadata: Option<Value>,
    #[serde(default)]
    accept_proposals: bool,
    /// The cell count of a large table, as the user was shown it.
    #[serde(default)]
    accept_cells: Option<u64>,
    /// `copy` (default) into the raw data folder, or `register` in place.
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    new_version: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Page {
    artifact_id: String,
    #[serde(default)]
    offset: Option<u64>,
    #[serde(default)]
    limit: Option<u64>,
    #[serde(default)]
    columns: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Named {
    artifact_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SetMetadata {
    artifact_id: String,
    metadata: Value,
    /// The `hash` the editor loaded; a file changed since then is kept.
    #[serde(default)]
    base_hash: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SavePipeline {
    artifact_id: String,
    pipeline: Value,
    #[serde(default)]
    name: Option<String>,
    /// The `hash` the editor loaded; a file changed since then is kept.
    #[serde(default)]
    base_hash: Option<String>,
}

/// The options that read the file the same way again: what the worker settled
/// on, and whatever the caller chose that it does not report.
fn replay_options(opened: &Value, given: Option<&Map<String, Value>>) -> Value {
    let mut options = opened["record"]["configuration"].clone();
    if let (Some(recorded), Some(given)) = (options.as_object_mut(), given) {
        for (key, value) in given {
            recorded.entry(key.clone()).or_insert_with(|| value.clone());
        }
    }
    options
}

/// The options that read back a canonical CSV exactly.
fn canonical_options(manifest: &ws::Manifest) -> Value {
    let mut options = json!({
        "format": "delimited", "encoding": "utf-8", "delimiter": ",", "quote": "\"",
        "decimal": ".", "header": true, "unitsRow": false, "skipLines": 0,
        "missingValues": [""],
    });
    let columns = manifest
        .generation
        .as_ref()
        .and_then(|g| g.configuration.as_ref())
        .and_then(|c| c.get("columns"))
        .and_then(Value::as_array);
    if let Some(columns) = columns {
        options["columnTypes"] = columns
            .iter()
            .enumerate()
            .map(|(i, c)| json!({ "index": i, "type": c["type"] }))
            .collect();
    }
    options
}

impl Analysis {
    pub(crate) fn import_preview(&self, value: Value, run: &Run) -> Result<Value> {
        let mut params = Map::new();
        for key in ["path", "options", "rows", "acceptCells"] {
            if !value[key].is_null() {
                params.insert(key.into(), value[key].clone());
            }
        }
        self.call(run, "import.preview", params.into())
    }

    pub(crate) fn import(&self, workspace: &ws::Workspace, a: Import, run: &Run) -> Result<Value> {
        writable(workspace)?;
        ws::check_id(&a.artifact_id)?;
        ws::check_id(&metadata_id(&a.artifact_id))?;
        let register = match a.mode.as_deref() {
            None | Some("copy") => false,
            Some("register") => true,
            Some(_) => return Err(invalid("mode is \"copy\" or \"register\"")),
        };
        let catalog = workspace.load()?;
        match catalog.artifacts.get(&a.artifact_id) {
            Some(m) if !a.new_version || m.value.artifact_type != "rawDataset" => {
                return Err(Error::new(
                    Code::Exists,
                    format!("{} already exists", a.artifact_id),
                ));
            }
            Some(_) => {}
            None if a.new_version => return Err(not_found("there is no dataset to update")),
            None => {}
        }
        // Metadata kept from the previous version unless new metadata is given.
        let previous = catalog.artifacts.get(&metadata_id(&a.artifact_id));
        let metadata = match (&a.metadata, previous) {
            (Some(given), _) => Some(given.clone()),
            (None, Some(m)) => Some(
                serde_json::from_slice(&read_artifact(workspace, &m.value.path)?)
                    .map_err(|e| invalid(format!("the metadata file is not JSON: {e}")))?,
            ),
            (None, None) => None,
        };

        let source_rel = register.then(|| inside(workspace, &a.path)).transpose()?;
        let mut params = json!({
            "path": a.path, "options": a.options.clone().unwrap_or_default(),
            "acceptProposals": a.accept_proposals,
        });
        if let Some(metadata) = metadata {
            params["metadata"] = metadata;
        }
        if let Some(cells) = a.accept_cells {
            params["acceptCells"] = cells.into();
        }
        let mut session = self.worker.session(&run.cancel, &*run.progress)?;
        let opened = session.call("dataset.open", params)?;
        session.call("dataset.close", json!({ "datasetId": opened["datasetId"] }))?;
        drop(session);

        let hash = opened["sha256"].as_str().unwrap_or_default().to_string();
        let rel = match source_rel {
            Some(rel) => rel,
            None => raw_place(workspace, &a.path, &a.artifact_id, &hash)?,
        };
        // The original is only read.
        let bytes = read_limited(&a.path, MAX_DATA)?;
        if ws::hash_bytes(&bytes) != hash {
            return Err(conflict("the file changed while it was imported"));
        }
        let found = workspace.manifest(&a.artifact_id)?;
        let mut manifest = found.map_or_else(
            || ws::Manifest::new(&a.artifact_id, "rawDataset", &rel),
            |m| m.value,
        );
        manifest.path = rel.clone();
        manifest.name = a.name.or(manifest.name);
        manifest.format = rel.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
        manifest.content_hash = Some(hash);
        manifest.extra.insert(
            "import".into(),
            json!({
                "options": replay_options(&opened, a.options.as_ref()),
                "acceptProposals": a.accept_proposals,
                "originalName": a.path.file_name().map(|n| n.to_string_lossy()),
                "libraries": opened["record"]["libraries"],
            }),
        );
        // The new version and its metadata appear together or not at all.
        let (metadata, document) =
            metadata_document(workspace, &a.artifact_id, &rel, &opened["metadata"])?;
        let ids = [a.artifact_id.clone(), metadata.artifact_id.clone()];
        let mut publication = workspace.begin(vec![manifest, metadata])?;
        publication.as_sources();
        publication.stage(&ids[0], &bytes)?;
        publication.stage(&ids[1], &document)?;
        publication.commit()?;
        if let (Some(cells), Some(hash)) = (a.accept_cells, opened["sha256"].as_str()) {
            self.confirm(hash, cells)?;
        }
        Ok(json!({
            "artifactId": a.artifact_id, "path": rel, "rows": opened["rows"],
            "columns": opened["columns"], "issues": opened["issues"],
        }))
    }

    /// The worker's dataset id and information for a dataset artifact.
    pub(crate) fn load_dataset(
        &self,
        session: &mut Session<'_>,
        workspace: &ws::Workspace,
        catalog: &ws::Catalog,
        id: &str,
    ) -> Result<(String, Value)> {
        let m = manifest(catalog, id)?;
        if !["rawDataset", "processedDataset"].contains(&m.artifact_type.as_str()) {
            return Err(invalid(format!("{id} is not a dataset")));
        }
        let path = workspace.resolve(&m.path)?;
        let hash = workspace
            .hash_file(&m.path)?
            .ok_or_else(|| not_found(format!("the file of {id} is missing")))?;
        let metadata = match catalog.artifacts.get(&metadata_id(id)) {
            Some(meta) => {
                let bytes = read_artifact(workspace, &meta.value.path)?;
                ws::DatasetMetadata::from_json(&bytes)?;
                Some(serde_json::from_slice::<Value>(&bytes).map_err(|e| invalid(e.to_string()))?)
            }
            None => None,
        };
        let import = m.extra.get("import");
        let (options, accept) = match (m.artifact_type.as_str(), import) {
            ("processedDataset", _) => (canonical_options(&m), true),
            (_, Some(import)) => (
                import["options"].clone(),
                import["acceptProposals"] == json!(true),
            ),
            _ => (json!({}), false),
        };
        let key = format!(
            "{}\n{id}\n{hash}\n{}\n{}",
            path.display(),
            metadata.as_ref().map(Value::to_string).unwrap_or_default(),
            options
        );
        let serial = session.serial();
        {
            let mut cache = lock(&self.datasets);
            cache.0.retain(|o| o.serial == serial);
            if let Some(open) = cache.0.iter().find(|o| o.key == key) {
                return Ok((open.id.clone(), open.info.clone()));
            }
        }
        let mut params = json!({
            "path": path, "options": options, "acceptProposals": accept, "expectedHash": hash,
        });
        if let Some(metadata) = metadata {
            params["metadata"] = metadata;
        }
        if let Some(cells) = self.confirmed_cells(&hash) {
            params["acceptCells"] = cells.into();
        }
        let info = session.call("dataset.open", params).map_err(|mut e| {
            // Says which table to ask about.
            if let Some(detail) = e.detail.as_mut() {
                if detail["workerCode"] == "limit.table" {
                    detail["artifactId"] = id.into();
                }
            }
            e
        })?;
        let dataset = info["datasetId"].as_str().unwrap_or_default().to_string();
        lock(&self.datasets).0.push(Open {
            key,
            serial,
            id: dataset.clone(),
            info: info.clone(),
        });
        Ok((dataset, info))
    }

    /// Closes all but the most recently opened datasets.
    pub(crate) fn trim(&self, session: &mut Session<'_>) {
        let old: Vec<String> = {
            let mut cache = lock(&self.datasets);
            let extra = cache.0.len().saturating_sub(KEPT);
            cache.0.drain(..extra).map(|o| o.id).collect()
        };
        for id in old {
            let _ = session.call("dataset.close", json!({ "datasetId": id }));
        }
    }

    /// Records that the user of this machine agreed to open a large dataset.
    pub(crate) fn accept_large(&self, workspace: &ws::Workspace, a: Accept) -> Result<Value> {
        if a.accept_cells > HARD_MAX_CELLS {
            return Err(invalid("the table is over the limit that can be confirmed"));
        }
        let catalog = workspace.load()?;
        let hash = workspace
            .hash_file(&manifest(&catalog, &a.artifact_id)?.path)?
            .ok_or_else(|| not_found(format!("the file of {} is missing", a.artifact_id)))?;
        self.confirm(&hash, a.accept_cells)?;
        Ok(json!({}))
    }

    pub(crate) fn page(&self, workspace: &ws::Workspace, a: Page, run: &Run) -> Result<Value> {
        let catalog = workspace.load()?;
        let mut session = self.worker.session(&run.cancel, &*run.progress)?;
        let (dataset, _) = self.load_dataset(&mut session, workspace, &catalog, &a.artifact_id)?;
        let mut params = json!({ "datasetId": dataset });
        for (key, value) in [("offset", a.offset), ("limit", a.limit)] {
            if let Some(value) = value {
                params[key] = json!(value);
            }
        }
        if let Some(columns) = a.columns {
            params["columns"] = json!(columns);
        }
        let page = session.call("dataset.page", params);
        self.trim(&mut session);
        page
    }

    pub(crate) fn metadata(&self, workspace: &ws::Workspace, a: Named, run: &Run) -> Result<Value> {
        let catalog = workspace.load()?;
        let mut session = self.worker.session(&run.cancel, &*run.progress)?;
        let (_, info) = self.load_dataset(&mut session, workspace, &catalog, &a.artifact_id)?;
        self.trim(&mut session);
        Ok(json!({
            "artifactId": a.artifact_id, "rows": info["rows"], "columns": info["columns"],
            "metadata": info["metadata"],
            "hash": metadata_hash(workspace, &catalog, &a.artifact_id)?,
        }))
    }

    pub(crate) fn set_metadata(
        &self,
        workspace: &ws::Workspace,
        a: SetMetadata,
        run: &Run,
    ) -> Result<Value> {
        writable(workspace)?;
        let catalog = workspace.load()?;
        let m = manifest(&catalog, &a.artifact_id)?;
        if m.artifact_type != "rawDataset" {
            return Err(invalid(
                "the metadata of a processed dataset is generated; change its pipeline or source",
            ));
        }
        let mut document = a.metadata;
        if document.get("schemaVersion").is_none() {
            document["schemaVersion"] = json!(ws::SCHEMA_VERSION);
        }
        ws::DatasetMetadata::from_json(&ws::canonical(&document))?;
        if let Some(base) = &a.base_hash {
            if metadata_hash(workspace, &catalog, &a.artifact_id)?.as_ref() != Some(base) {
                return Err(conflict("the metadata changed since it was read"));
            }
        }
        // The worker checks that the columns exist and fit.
        let mut session = self.worker.session(&run.cancel, &*run.progress)?;
        let (dataset, _) = self.load_dataset(&mut session, workspace, &catalog, &a.artifact_id)?;
        session.call(
            "dataset.setMetadata",
            json!({ "datasetId": dataset, "metadata": document }),
        )?;
        // The open copy now differs from the file it is filed under.
        lock(&self.datasets).0.retain(|o| o.id != dataset);
        session.call("dataset.close", json!({ "datasetId": dataset }))?;
        drop(session);
        let (metadata, bytes) = metadata_document(workspace, &a.artifact_id, &m.path, &document)?;
        let saved = save_source(workspace, metadata, &bytes, None)?;
        Ok(json!({ "artifactId": a.artifact_id, "metadata": document, "hash": saved.content_hash }))
    }

    pub(crate) fn save_pipeline(
        &self,
        workspace: &ws::Workspace,
        a: SavePipeline,
        run: &Run,
    ) -> Result<Value> {
        ws::check_id(&a.artifact_id)?;
        self.call(run, "pipeline.validate", json!({ "pipeline": a.pipeline }))?;
        let catalog = workspace.load()?;
        let path = match catalog.artifacts.get(&a.artifact_id) {
            Some(m) => m.value.path.clone(),
            None => join(
                &workspace.config().directories.pipelines,
                &format!("{}.json", a.artifact_id),
            ),
        };
        if let Some(base) = &a.base_hash {
            if workspace.hash_file(&path)?.as_ref() != Some(base) {
                return Err(conflict(format!("{path} changed since it was read")));
            }
        }
        let manifest = ws::Manifest::new(&a.artifact_id, "analysisConfiguration", &path);
        let saved = save_source(workspace, manifest, &ws::canonical(&a.pipeline), a.name)?;
        Ok(json!({ "artifactId": a.artifact_id, "path": saved.path, "hash": saved.content_hash }))
    }

    pub(crate) fn pipeline(&self, workspace: &ws::Workspace, a: Named) -> Result<Value> {
        let m = manifest(&workspace.load()?, &a.artifact_id)?;
        let bytes = read_artifact(workspace, &m.path)?;
        let pipeline: Value = serde_json::from_slice(&bytes)
            .map_err(|e| invalid(format!("the pipeline is not JSON: {e}")))?;
        Ok(
            json!({ "artifactId": a.artifact_id, "path": m.path, "pipeline": pipeline,
                   "hash": ws::hash_bytes(&bytes) }),
        )
    }
}
