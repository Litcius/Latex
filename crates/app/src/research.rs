//! The research workspace as seen from one open project.
//! The contract is docs/architecture/research.md.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::time::Duration;

use litcius_core::watch::{self, WatchHandle};
use litcius_core::{config, fsops, paths, rootdoc, Code, Core, CoreError, CoreEvent};
use litcius_impact::latex::{commands, uncommented, Command};
use litcius_workspace as ws;
use serde_json::{json, Value};

use crate::Events;

pub const OPERATIONS: [&str; 26] = [
    "researchStatus",
    "researchAllow",
    "researchArtifact",
    "researchInsert",
    "researchLocate",
    "researchRefresh",
    "researchInit",
    "researchRegister",
    "researchRecover",
    "researchImpact",
    "researchClaims",
    "researchClaimCreate",
    "researchClaimReanchor",
    "researchClaimRemove",
    "researchClaimReview",
    "researchAudit",
    "researchSi",
    "researchSiSave",
    "researchSiGenerate",
    "researchSnapshots",
    "researchSnapshotCreate",
    "researchSnapshot",
    "researchSnapshotVerify",
    "researchSnapshotRestore",
    "researchDiff",
    "researchValidate",
];

/// How far above a project its workspace may be.
const MAX_ABOVE: usize = 4;
/// Where copies of artifacts outside the project go.
const LINKED: &str = "linked";
const RECORD: &str = "linked/litcius-links.json";
const POLL: Duration = Duration::from_millis(500);
const MAX_TEXT: u64 = 4 << 20;
const MAX_COPY: u64 = 256 << 20;

type Result<T> = std::result::Result<T, CoreError>;

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

fn invalid(m: impl Into<String>) -> CoreError {
    CoreError::invalid_input(m)
}

fn conflict(m: impl Into<String>) -> CoreError {
    CoreError::new(Code::Conflict, m)
}

fn convert(e: ws::Error) -> CoreError {
    let code = match e.code {
        ws::Code::NotFound => Code::NotFound,
        ws::Code::Conflict | ws::Code::Busy => Code::Conflict,
        ws::Code::InvalidPath => Code::InvalidPath,
        ws::Code::InvalidInput | ws::Code::Unsupported => Code::InvalidInput,
        ws::Code::Io => Code::Io,
    };
    CoreError::new(code, e.message)
}

/// Where the workspace of a project is.
struct Found {
    project: PathBuf,
    root: PathBuf,
    /// The project folder relative to the workspace root; empty when the same.
    prefix: String,
}

impl Found {
    fn relation(&self) -> &'static str {
        if self.prefix.is_empty() {
            "project"
        } else {
            "parent"
        }
    }

    /// The project path of a workspace path, if it lies inside the project.
    fn inside(&self, rel: &str) -> Option<String> {
        if self.prefix.is_empty() {
            return Some(rel.into());
        }
        let mut parts = rel.split('/');
        for expected in self.prefix.split('/') {
            if ws::fold(parts.next()?) != ws::fold(expected) {
                return None;
            }
        }
        let rest: Vec<&str> = parts.collect();
        (!rest.is_empty()).then(|| rest.join("/"))
    }

    /// The path TeX uses, relative to the project (its compile folder), and
    /// whether that needs a copy.
    fn latex_path(&self, rel: &str) -> Result<(String, bool)> {
        let (path, copy) = match self.inside(rel) {
            Some(p) => (p, false),
            None => (format!("{LINKED}/{rel}"), true),
        };
        if path.contains(['%', '#', '{', '}', '\\', '^', '~', '$', '"'])
            || path.split('/').any(|p| p.starts_with('.'))
        {
            return Err(invalid(format!(
                "{rel:?} cannot be written in LaTeX; rename the file"
            )));
        }
        Ok((path, copy))
    }
}

struct Bound {
    found: Found,
    config: Option<String>,
    workspace: Arc<ws::Workspace>,
    _watch: Option<WatchHandle>,
    _poll: mpsc::Sender<()>,
}

pub(crate) struct Research {
    core: Arc<Core>,
    events: Arc<dyn Events>,
    /// Which parent workspaces the user let each project use.
    access: PathBuf,
    access_lock: Mutex<()>,
    bound: Mutex<HashMap<String, Arc<Bound>>>,
}

/// A copy of an artifact inside the project.
struct Link {
    path: String,
    artifact: String,
    source_hash: String,
}

fn arg<'a>(args: &'a Value, key: &str) -> Result<&'a str> {
    args[key]
        .as_str()
        .ok_or_else(|| invalid(format!("invalid arguments: missing {key}")))
}

fn read_small(path: &Path, max: u64) -> Result<Vec<u8>> {
    let meta = std::fs::metadata(path)?;
    if !meta.is_file() || meta.len() > max {
        return Err(invalid(format!("{path:?} is not a file or is too large")));
    }
    Ok(litcius_core::retry::read(path)?)
}

/// Gives every `file` and `path` of a result its path in the project, or null.
fn add_project_paths(value: &mut Value, found: &Found) {
    match value {
        Value::Array(list) => list.iter_mut().for_each(|v| add_project_paths(v, found)),
        Value::Object(object) => {
            object
                .values_mut()
                .for_each(|v| add_project_paths(v, found));
            for (key, added) in [("file", "projectFile"), ("path", "projectPath")] {
                if let Some(path) = object.get(key).and_then(Value::as_str) {
                    let inside = json!(found.inside(path));
                    object.insert(added.into(), inside);
                }
            }
        }
        _ => {}
    }
}

/// A project file, resolved without leaving the project.
fn project_file(found: &Found, rel: &str) -> Result<PathBuf> {
    paths::resolve(&found.project, rel)
}

fn links(found: &Found) -> Vec<Link> {
    let Some(value) = project_file(found, RECORD)
        .and_then(|p| read_small(&p, MAX_TEXT))
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
    else {
        return Vec::new();
    };
    value["links"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|l| {
            let path = l["path"].as_str()?;
            // The record travels with the project, so it is not trusted.
            (path.starts_with("linked/") && paths::check_relative(path).is_ok()).then(|| Link {
                path: path.into(),
                artifact: l["artifactId"].as_str().unwrap_or_default().into(),
                source_hash: l["sourceHash"].as_str().unwrap_or_default().into(),
            })
        })
        .collect()
}

fn save_links(found: &Found, list: &[Link]) -> Result<()> {
    let value = json!({
        "schemaVersion": "1.0",
        "links": list.iter().map(|l| json!({
            "path": l.path, "artifactId": l.artifact, "sourceHash": l.source_hash,
        })).collect::<Vec<_>>(),
    });
    let path = writable_copy(found, RECORD)?;
    fsops::atomic_write(&path, &ws::canonical(&value))
}

/// A path below `linked/` that goes through no link, with its folder made.
fn writable_copy(found: &Found, rel: &str) -> Result<PathBuf> {
    paths::check_relative(rel)?;
    let mut path = found.project.clone();
    for part in rel.split('/') {
        path.push(part);
        if std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err(CoreError::invalid_path(format!(
                "{rel} goes through a link"
            )));
        }
    }
    let path = project_file(found, rel)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    Ok(path)
}

fn disk_hash(path: &Path) -> Result<Option<String>> {
    match litcius_core::retry::read(path) {
        Ok(bytes) => Ok(Some(ws::hash_bytes(&bytes))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// Hash of the declared dependencies and the names of the journals.
fn private_state(private: &Path) -> (Option<String>, BTreeSet<String>) {
    let edges = private.join("dependencies.json");
    let edges = read_small(&edges, MAX_TEXT)
        .ok()
        .map(|b| ws::hash_bytes(&b));
    let journals = std::fs::read_dir(private.join("journal"))
        .into_iter()
        .flatten()
        .filter_map(|e| Some(e.ok()?.file_name().to_string_lossy().into_owned()))
        .filter(|name| name.ends_with(".json"))
        .collect();
    (edges, journals)
}

/// The artifact's bytes, only if they are still those the status saw.
fn source_bytes(workspace: &ws::Workspace, rel: &str, hash: &str) -> Result<Vec<u8>> {
    let bytes = read_small(&workspace.resolve(rel).map_err(convert)?, MAX_COPY)?;
    if ws::hash_bytes(&bytes) != hash {
        return Err(conflict(format!("{rel} is changing; try again")));
    }
    Ok(bytes)
}

/// Copies `bytes` to `linked/...`, never over a file someone else wrote.
/// Returns false if it was already there.
fn put_copy(
    found: &Found,
    list: &mut Vec<Link>,
    path: &str,
    artifact: &str,
    bytes: &[u8],
) -> Result<bool> {
    let target = writable_copy(found, path)?;
    let new = ws::hash_bytes(bytes);
    let current = disk_hash(&target)?;
    let ours = list.iter().find(|l| l.path == path);
    if let Some(current) = &current {
        if *current != new && ours.is_none_or(|l| l.source_hash != *current) {
            return Err(conflict(format!(
                "{path} was not written by Litcius or was edited; it is not overwritten"
            )));
        }
    }
    let write = current.as_ref() != Some(&new);
    if write {
        fsops::atomic_write(&target, bytes)?;
    }
    list.retain(|l| l.path != path);
    list.push(Link {
        path: path.into(),
        artifact: artifact.into(),
        source_hash: new,
    });
    list.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(write)
}

fn normal(path: &str) -> &str {
    let path = path.trim().trim_matches('"');
    path.strip_prefix("./").unwrap_or(path)
}

fn has_extension(path: &str) -> bool {
    path.rsplit('/').next().is_some_and(|n| n.contains('.'))
}

/// Whether some `\input` in the uncommented text reads `path`.
fn inputs_file(text: &str, path: &str) -> bool {
    commands(text).iter().any(|c| {
        c.name == "input"
            && c.argument.is_some_and(|a| {
                let a = normal(a);
                a == path || (!has_extension(a) && format!("{a}.tex") == path)
            })
    })
}

fn has_document(text: &str) -> bool {
    text.contains("\\begin{document}")
}

fn line_end(text: &str, at: usize) -> usize {
    text[at..].find('\n').map_or(text.len(), |n| at + n + 1)
}

/// Edits (byte offset, inserted text) adding what a preamble lacks.
fn preamble_edits(text: &str, packages: &[&str], inputs: &[String]) -> Vec<(usize, String)> {
    let masked = uncommented(text);
    let Some(begin) = masked.find("\\begin{document}") else {
        return Vec::new();
    };
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let preamble = &masked[..begin];
    let mut present = Vec::new();
    let mut after = None;
    let mut class = None;
    for c in commands(preamble) {
        match c.name {
            "usepackage" | "RequirePackage" => {
                present.extend(c.argument.unwrap_or("").split(',').map(str::trim));
                after = Some(c.to);
            }
            "documentclass" => class = Some(c.to),
            _ => {}
        }
    }
    let mut edits: Vec<(usize, String)> = Vec::new();
    let missing: String = packages
        .iter()
        .filter(|p| !present.contains(*p))
        .map(|p| format!("\\usepackage{{{p}}}{eol}"))
        .collect();
    let line_start = masked[..begin].rfind('\n').map_or(0, |n| n + 1);
    let before_begin = if masked[line_start..begin].trim().is_empty() {
        line_start
    } else {
        begin
    };
    if !missing.is_empty() {
        let at = after
            .or(class)
            .map(|end| line_end(text, end))
            .filter(|end| *end <= before_begin);
        edits.push((at.unwrap_or(before_begin), missing));
    }
    let wanted: String = inputs
        .iter()
        .filter(|i| !inputs_file(&masked, i))
        .map(|i| format!("\\input{{{i}}}{eol}"))
        .collect();
    if !wanted.is_empty() {
        match edits.iter_mut().find(|e| e.0 == before_begin) {
            Some(edit) => edit.1.push_str(&wanted),
            None => edits.push((before_begin, wanted)),
        }
    }
    edits
}

/// The editor counts in UTF-16 units.
fn utf16(text: &str, byte: usize) -> usize {
    text[..byte].encode_utf16().count()
}

/// The macros a generated macro file defines.
fn macros_in(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|l| l.strip_prefix("\\newcommand{\\")?.split_once('}'))
        .map(|(name, _)| name.to_string())
        .filter(|n| n.bytes().all(|b| b.is_ascii_alphabetic()))
        .collect()
}

fn extension(path: &str) -> String {
    path.rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default()
}

fn content_packages(text: &str) -> Vec<&'static str> {
    [
        ("\\begin{tikzpicture}", "tikz"),
        ("\\begin{axis}", "pgfplots"),
        ("\\toprule", "booktabs"),
        ("\\midrule", "booktabs"),
        ("\\multirow", "multirow"),
        ("\\begin{tabularx}", "tabularx"),
        ("\\begin{longtable}", "longtable"),
        ("\\SI{", "siunitx"),
        ("\\num{", "siunitx"),
    ]
    .iter()
    .filter(|(mark, _)| text.contains(mark))
    .map(|(_, package)| *package)
    .collect()
}

/// Everything read from the workspace for one operation.
struct View {
    bound: Arc<Bound>,
    catalog: ws::Catalog,
    report: ws::Report,
}

impl View {
    fn manifest(&self, id: &str) -> Result<&ws::Manifest> {
        self.catalog
            .artifacts
            .get(id)
            .map(|m| &m.value)
            .ok_or_else(|| CoreError::not_found(format!("no artifact {id:?}")))
    }

    fn text(&self, rel: &str) -> Option<String> {
        let path = self.bound.workspace.resolve(rel).ok()?;
        String::from_utf8(read_small(&path, MAX_TEXT).ok()?).ok()
    }

    /// Generated macro files and the names they define.
    fn macro_files(&self) -> Vec<(&str, &ws::Manifest, Vec<String>)> {
        self.catalog
            .artifacts
            .iter()
            .filter(|(_, m)| {
                m.value.artifact_type == "numericalResult" && extension(&m.value.path) == "tex"
            })
            .filter_map(|(id, m)| {
                let names = macros_in(&self.text(&m.value.path)?);
                Some((id.as_str(), &m.value, names))
            })
            .collect()
    }

    fn values(&self, id: &str, manifest: &ws::Manifest) -> Option<Value> {
        let holder = |m: &ws::Manifest| m.path.ends_with(".values.json").then(|| m.path.clone());
        let path = holder(manifest).or_else(|| {
            self.report
                .graph
                .dependencies(id)
                .filter_map(|d| self.catalog.artifacts.get(d))
                .find_map(|d| holder(&d.value))
        })?;
        let text = self.text(&path)?;
        let set = <ws::ValueSet as ws::Document>::from_json(text.as_bytes()).ok()?;
        serde_json::to_value(set.values).ok()
    }

    /// The artifact a path written in the manuscript means, if exactly one.
    fn by_reference(&self, reference: &str, links: &[Link]) -> Option<String> {
        let reference = normal(reference);
        let found = &self.bound.found;
        let owner = |path: &str| -> Option<String> {
            let linked = links.iter().find(|l| l.path == path);
            if let Some(link) = linked {
                return Some(link.artifact.clone());
            }
            let mut owners = self.catalog.artifacts.iter().filter(|(_, m)| {
                found
                    .inside(&m.value.path)
                    .is_some_and(|p| ws::fold(&p) == ws::fold(path))
            });
            let first = owners.next()?.0.clone();
            owners.next().is_none().then_some(first)
        };
        if has_extension(reference) {
            return owner(reference);
        }
        // TeX picks the extension, so it must be the only file there could be.
        let mut there = ["", ".tex", ".pdf", ".png", ".jpg", ".jpeg", ".eps"]
            .iter()
            .map(|e| format!("{reference}{e}"))
            .filter(|p| project_file(found, p).is_ok_and(|f| f.is_file()) || owner(p).is_some());
        let only = there.next()?;
        there.next().is_none().then(|| owner(&only))?
    }
}

impl Research {
    pub(crate) fn new(core: Arc<Core>, events: Arc<dyn Events>, access: PathBuf) -> Self {
        Self {
            core,
            events,
            access,
            access_lock: Mutex::new(()),
            bound: Mutex::default(),
        }
    }

    pub(crate) fn dispatch(&self, name: &str, args: Value) -> Result<Value> {
        let project = arg(&args, "projectId")?;
        match name {
            "researchStatus" => self.status(project),
            "researchAllow" => {
                let allow = args["allow"]
                    .as_bool()
                    .ok_or_else(|| invalid("invalid arguments: missing allow"))?;
                self.allow(project, arg(&args, "root")?, allow)
            }
            "researchArtifact" => self.artifact(project, arg(&args, "artifactId")?),
            "researchInsert" => self.insert(project, &args),
            "researchLocate" => self.locate(project, &args),
            "researchRefresh" => self.refresh(project),
            "researchInit" => self.init(project, args["name"].as_str()),
            "researchRegister" => self.register(project, &args),
            "researchRecover" => self.recover(project, args["force"].as_bool() == Some(true)),
            "researchImpact" => self.impact(project, "impact", args.clone()),
            "researchClaims" => self.impact(project, "claims", args.clone()),
            "researchClaimCreate" => self.impact(project, "claimCreate", args.clone()),
            "researchClaimReanchor" => self.impact(project, "claimReanchor", args.clone()),
            "researchClaimRemove" => self.impact(project, "claimRemove", args.clone()),
            "researchClaimReview" => self.impact(project, "claimReview", args.clone()),
            "researchAudit" => self.impact(project, "audit", args.clone()),
            "researchSi" => self.supporting(project, "si", &args),
            "researchSiSave" => self.supporting(project, "siSave", &args),
            "researchSiGenerate" => self.supporting(project, "siGenerate", &args),
            "researchSnapshots" => self.publication(project, "snapshots", &args),
            "researchSnapshotCreate" => self.publication(project, "snapshotCreate", &args),
            "researchSnapshot" => self.publication(project, "snapshot", &args),
            "researchSnapshotVerify" => self.publication(project, "snapshotVerify", &args),
            "researchSnapshotRestore" => self.publication(project, "snapshotRestore", &args),
            "researchDiff" => self.publication(project, "diff", &args),
            "researchValidate" => self.publication(project, "validate", &args),
            _ => Err(CoreError::not_found(format!("unknown operation {name:?}"))),
        }
    }

    fn project_root(&self, id: &str) -> Result<PathBuf> {
        self.core
            .project_root(id)
            .ok_or_else(|| CoreError::not_found("the project is not open"))
    }

    /// The nearest folder at or above the project that was made a workspace,
    /// else the project itself if it holds manifests. Only existence is tested.
    fn find(&self, id: &str) -> Result<Option<Found>> {
        let project = self.project_root(id)?;
        let marked = |dir: &Path| dir.join(".litcius").join("workspace.json").is_file();
        let above = project.ancestors().take(MAX_ABOVE + 1);
        let root = match above.into_iter().find(|d| marked(d)) {
            Some(dir) => dir.to_path_buf(),
            None if project.join("results/manifests").is_dir() => project.clone(),
            None => return Ok(None),
        };
        let prefix = paths::to_relative(&root, &project).unwrap_or_default();
        Ok(Some(Found {
            project,
            root,
            prefix,
        }))
    }

    fn granted(&self, found: &Found) -> bool {
        found.prefix.is_empty()
            || self.grants()[found.project.to_string_lossy().as_ref()].as_str()
                == Some(&found.root.to_string_lossy())
    }

    fn grants(&self) -> Value {
        read_small(&self.access, MAX_TEXT)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({}))
    }

    /// The opened workspace, watched; reopened when its configuration changes.
    fn open(&self, id: &str, found: Found) -> Result<Arc<Bound>> {
        let config = disk_hash(&found.root.join(".litcius/workspace.json"))?;
        let mut bound = lock(&self.bound);
        if let Some(b) = bound.get(id) {
            if b.found.root == found.root && b.config == config {
                return Ok(b.clone());
            }
        }
        let workspace = Arc::new(ws::Workspace::open(&found.root).map_err(convert)?);
        let next = Arc::new(Bound {
            _watch: self.watch(id, &found.root, workspace.clone()),
            _poll: self.poll(id, &found.root),
            found,
            config,
            workspace,
        });
        bound.retain(|other, _| self.core.project_root(other).is_some());
        bound.insert(id.into(), next.clone());
        Ok(next)
    }

    fn watch(&self, id: &str, root: &Path, workspace: Arc<ws::Workspace>) -> Option<WatchHandle> {
        let (core, events, id) = (self.core.clone(), self.events.clone(), id.to_string());
        let sink = move |event: CoreEvent| {
            let CoreEvent::FsChanged { paths, .. } = event else {
                return;
            };
            if core.project_root(&id).is_none() {
                return;
            }
            let manifests = format!("{}/", workspace.config().directories.manifests);
            let Ok(catalog) = workspace.load() else {
                return;
            };
            let paths: Vec<&String> = paths
                .iter()
                .filter(|p| {
                    p.starts_with(&manifests)
                        || catalog.artifacts.values().any(|m| m.value.path == **p)
                })
                .collect();
            if !paths.is_empty() {
                events.emit(
                    "researchChanged",
                    json!({ "projectId": id, "paths": paths }),
                );
            }
        };
        watch::start(root.to_path_buf(), String::new(), Arc::new(sink))
    }

    /// The core's watcher ignores `.litcius`, so the two things there that
    /// change what a status says are polled until the sender is dropped.
    fn poll(&self, id: &str, root: &Path) -> mpsc::Sender<()> {
        let (core, events, id) = (self.core.clone(), self.events.clone(), id.to_string());
        let (stop, stopped) = mpsc::channel::<()>();
        let private = root.join(".litcius");
        let mut before = private_state(&private);
        std::thread::spawn(move || {
            while stopped.recv_timeout(POLL) == Err(mpsc::RecvTimeoutError::Timeout) {
                if core.project_root(&id).is_none() {
                    continue;
                }
                let now = private_state(&private);
                let mut paths = Vec::new();
                if now.0 != before.0 {
                    paths.push(".litcius/dependencies.json");
                }
                if now.1 != before.1 {
                    paths.push(".litcius/journal");
                }
                before = now;
                if !paths.is_empty() {
                    events.emit(
                        "researchChanged",
                        json!({ "projectId": id, "paths": paths }),
                    );
                }
            }
        });
        stop
    }

    /// Change impact and claims (docs/architecture/impact.md), with the
    /// editor's project paths translated to and from workspace paths.
    fn impact(&self, id: &str, operation: &str, mut args: Value) -> Result<Value> {
        let bound = self.bind(id)?;
        let found = &bound.found;
        let outward = |path: &str| match found.prefix.as_str() {
            "" => path.to_string(),
            prefix => format!("{prefix}/{path}"),
        };
        if let Some(path) = args["path"].as_str() {
            paths::check_relative(path)?;
            args["path"] = outward(path).into();
        }
        if let Some(buffers) = args["buffers"].as_object() {
            args["buffers"] = buffers
                .iter()
                .map(|(path, text)| (outward(path), text.clone()))
                .collect::<serde_json::Map<_, _>>()
                .into();
        }
        let mut result =
            litcius_impact::run(&bound.workspace, operation, &args).map_err(convert)?;
        add_project_paths(&mut result, found);
        Ok(result)
    }

    /// Supporting Information (docs/architecture/supporting-information.md).
    fn supporting(&self, id: &str, operation: &str, args: &Value) -> Result<Value> {
        let bound = self.bind(id)?;
        let mut result = litcius_si::run(&bound.workspace, operation, args).map_err(convert)?;
        add_project_paths(&mut result, &bound.found);
        Ok(result)
    }

    /// Snapshots and the research diff (docs/architecture/publication.md).
    fn publication(&self, id: &str, operation: &str, args: &Value) -> Result<Value> {
        let bound = self.bind(id)?;
        let mut result =
            litcius_publish::run(&bound.workspace, operation, args).map_err(convert)?;
        add_project_paths(&mut result, &bound.found);
        Ok(result)
    }

    fn recover(&self, id: &str, force: bool) -> Result<Value> {
        let bound = self.bind(id)?;
        let done = bound.workspace.recover(force).map_err(convert)?;
        let recovered: Vec<Value> = done
            .into_iter()
            .map(|r| match r {
                ws::Recovery::RolledBack(id) => json!({ "id": id, "outcome": "rolledBack" }),
                ws::Recovery::Completed(id) => json!({ "id": id, "outcome": "completed" }),
                ws::Recovery::Blocked(id, why) => {
                    json!({ "id": id, "outcome": "blocked", "message": why })
                }
            })
            .collect();
        Ok(json!({ "recovered": recovered, "status": self.status(id)? }))
    }

    /// The workspace, if the project may use it.
    fn bind(&self, id: &str) -> Result<Arc<Bound>> {
        let found = self
            .find(id)?
            .ok_or_else(|| CoreError::not_found("this folder is not a research workspace"))?;
        if !self.granted(&found) {
            return Err(CoreError::new(
                Code::NotTrusted,
                "the workspace is above the project folder; allow its use first",
            )
            .with_detail(json!({ "reason": "workspaceAccess", "root": found.root })));
        }
        self.open(id, found)
    }

    fn view(&self, id: &str) -> Result<View> {
        let bound = self.bind(id)?;
        let report = bound.workspace.status().map_err(convert)?;
        let catalog = bound.workspace.load().map_err(convert)?;
        Ok(View {
            bound,
            catalog,
            report,
        })
    }

    fn pending(view: &View) -> Result<bool> {
        view.bound.workspace.publication_pending().map_err(convert)
    }

    fn status(&self, id: &str) -> Result<Value> {
        let empty = |workspace: Value| {
            json!({ "workspace": workspace, "artifacts": [], "publicationPending": false,
                    "problems": [], "links": [] })
        };
        let Some(found) = self.find(id)? else {
            return Ok(empty(Value::Null));
        };
        if !self.granted(&found) {
            return Ok(empty(json!({
                "root": found.root, "relation": found.relation(), "projectPath": found.prefix,
                "access": "required", "name": null, "initialized": true, "readOnly": null,
            })));
        }
        let view = self.view(id)?;
        let Bound {
            found, workspace, ..
        } = view.bound.as_ref();
        let artifacts: Vec<Value> = view
            .report
            .artifacts
            .iter()
            .filter_map(|(id, status)| {
                let m = view.manifest(id).ok()?;
                Some(json!({
                    "artifactId": id, "type": m.artifact_type, "name": m.name, "path": m.path,
                    "projectPath": found.inside(&m.path),
                    "state": status.state, "reasons": status.reasons,
                }))
            })
            .collect();
        let links: Vec<Value> = links(found)
            .iter()
            .map(|l| {
                let rel = match found.prefix.as_str() {
                    "" => l.path.clone(),
                    prefix => format!("{prefix}/{}", l.path),
                };
                let now = workspace.cached_hash_file(&rel).ok().flatten();
                let source = view.report.artifacts.get(&l.artifact);
                let state = match (now, source.and_then(|s| s.content_hash.as_ref())) {
                    (None, _) => "missing",
                    (Some(now), _) if now != l.source_hash => "edited",
                    (_, None) => "orphaned",
                    (_, Some(source)) if *source != l.source_hash => "outdated",
                    _ => "current",
                };
                json!({ "artifactId": l.artifact, "path": l.path, "state": state })
            })
            .collect();
        let problems: Vec<Value> = view
            .report
            .problems
            .iter()
            .map(|p| json!({ "path": p.path, "artifact": p.artifact, "message": p.message }))
            .collect();
        Ok(json!({
            "workspace": {
                "root": found.root, "relation": found.relation(), "projectPath": found.prefix,
                "access": "granted", "name": workspace.config().name,
                "initialized": workspace.is_initialized(), "readOnly": workspace.is_read_only(),
            },
            "artifacts": artifacts,
            "publicationPending": Self::pending(&view)?,
            "problems": problems,
            "links": links,
        }))
    }

    fn allow(&self, id: &str, root: &str, allow: bool) -> Result<Value> {
        let found = self
            .find(id)?
            .filter(|f| !f.prefix.is_empty() && f.root.to_string_lossy() == root)
            .ok_or_else(|| invalid("that is not the workspace above this project"))?;
        {
            let _one = lock(&self.access_lock);
            let mut grants = self.grants();
            let key = found.project.to_string_lossy().into_owned();
            if let Some(map) = grants.as_object_mut() {
                if allow {
                    map.insert(key, json!(root));
                } else {
                    map.remove(&key);
                }
            }
            if let Some(dir) = self.access.parent() {
                std::fs::create_dir_all(dir)?;
            }
            fsops::atomic_write(&self.access, &ws::canonical(&grants))?;
        }
        if !allow {
            lock(&self.bound).remove(id);
        }
        self.status(id)
    }

    fn artifact(&self, project: &str, id: &str) -> Result<Value> {
        let view = self.view(project)?;
        let m = view.manifest(id)?;
        let status = &view.report.artifacts[id];
        let graph = &view.report.graph;
        let current = |id: &str| {
            view.report
                .artifacts
                .get(id)
                .and_then(|s| s.content_hash.clone())
        };
        let related = |ids: std::collections::BTreeSet<String>, direct: Vec<&str>| -> Vec<Value> {
            ids.iter()
                .map(|other| {
                    let o = view.catalog.artifacts.get(other).map(|m| &m.value);
                    let state = view.report.artifacts.get(other).map(|s| s.state);
                    json!({
                        "artifactId": other,
                        "type": o.map(|m| &m.artifact_type),
                        "name": o.and_then(|m| m.name.as_ref()),
                        "path": o.map(|m| &m.path),
                        "state": state.unwrap_or(ws::State::Missing),
                        "direct": direct.contains(&other.as_str()),
                    })
                })
                .collect()
        };
        let recorded = m.generation.as_ref().map(|g| &g.inputs);
        let inputs: Vec<Value> = graph
            .dependencies(id)
            .map(|dep| {
                let used = recorded.and_then(|r| r.get(dep));
                let now = current(dep);
                let changed = used.zip(now.as_ref()).map(|(a, b)| a != b);
                json!({
                    "artifactId": dep,
                    "path": view.catalog.artifacts.get(dep).map(|d| &d.value.path),
                    "usedHash": used, "currentHash": now, "changed": changed,
                })
            })
            .collect();
        let g = m.generation.as_ref();
        let generator = g.and_then(|g| g.generator.as_ref());
        let mut unknown = Vec::new();
        for (field, absent) in [
            ("name", m.name.is_none()),
            ("format", m.format.is_none()),
            ("contentHash", m.content_hash.is_none()),
            ("createdAt", m.created_at.is_none()),
            ("modifiedAt", m.modified_at.is_none()),
            ("validation", m.validation.is_none()),
            ("generation", g.is_none()),
            ("generator", generator.is_none()),
            (
                "generatorVersion",
                generator.is_none_or(|g| g.version.is_none()),
            ),
            ("generatedAt", g.is_none_or(|g| g.generated_at.is_none())),
            ("configuration", g.is_none_or(|g| g.configuration.is_none())),
        ] {
            if absent {
                unknown.push(field);
            }
        }
        let previous = view
            .bound
            .workspace
            .previous_output(id)
            .map_err(convert)?
            .and_then(|(path, hash)| {
                let size = std::fs::metadata(path).ok()?.len();
                Some(json!({ "hash": hash, "size": size }))
            });
        Ok(json!({
            "artifactId": id,
            "type": m.artifact_type,
            "name": m.name,
            "path": m.path,
            "projectPath": view.bound.found.inside(&m.path),
            "state": status.state,
            "reasons": status.reasons,
            "manifest": serde_json::to_value(m)?,
            "contentHash": { "recorded": m.content_hash, "current": status.content_hash },
            "previousOutput": previous,
            "values": view.values(id, m),
            "inputs": inputs,
            "upstream": related(graph.upstream(id), graph.dependencies(id).collect()),
            "downstream": related(graph.downstream(id), graph.dependents(id).collect()),
            "generation": g.map(|g| json!({
                "generationId": g.generation_id,
                "generator": g.generator.as_ref().map(|x| json!({ "name": x.name, "version": x.version })),
                "generatedAt": g.generated_at,
                "configuration": g.configuration,
                "members": g.members,
            })),
            "unknown": unknown,
        }))
    }

    /// The root document whose preamble serves `target`.
    fn root_document(&self, found: &Found, target: &str, text: &str) -> Option<String> {
        if has_document(&uncommented(text)) {
            return Some(target.into());
        }
        config::load(&found.project)
            .root_document
            .filter(|d| project_file(found, d).is_ok_and(|p| p.is_file()))
            .or_else(|| rootdoc::candidates(&found.project, None).into_iter().next())
    }

    fn insert(&self, project: &str, args: &Value) -> Result<Value> {
        let requested = arg(args, "artifactId")?;
        let target = arg(args, "path")?;
        if !["tex", "ltx", "tikz"].contains(&extension(target).as_str()) {
            return Err(invalid("artifacts are inserted into LaTeX files"));
        }
        let view = self.view(project)?;
        let found = &view.bound.found;
        // The editor's buffer if it sent one, else the file.
        let source = |rel: &str| -> Result<(String, Option<String>)> {
            if let Some(text) = args["buffers"][rel].as_str() {
                return Ok((text.into(), None));
            }
            let bytes = read_small(&project_file(found, rel)?, MAX_TEXT)?;
            Ok((fsops::decode(&bytes)?.0, Some(fsops::hash(&bytes))))
        };
        let target_text = source(target)?.0;

        let mut id = requested.to_string();
        // A value set is used through the macro file generated from it.
        if view.manifest(&id)?.path.ends_with(".values.json") {
            let files = view.macro_files();
            let mut users = files
                .iter()
                .filter(|f| view.report.graph.dependencies(f.0).any(|d| d == id));
            id = match (users.next(), users.next()) {
                (Some(one), None) => one.0.to_string(),
                _ => return Err(invalid(format!("{requested} has no single macro file"))),
            };
        }
        let m = view.manifest(&id)?;
        let status = &view.report.artifacts[&id];
        let Some(hash) = status.content_hash.clone() else {
            return Err(CoreError::not_found(format!("{} does not exist", m.path)));
        };
        if Self::pending(&view)? || status.incomplete {
            return Err(conflict(
                "a publication of this artifact is incomplete; wait for it or recover it",
            ));
        }
        let mut warnings = Vec::new();
        if !matches!(status.state, ws::State::Current | ws::State::Frozen) {
            let state = serde_json::to_value(status.state)?;
            warnings.push(format!(
                "{id} is {}: {}",
                state.as_str().unwrap_or_default(),
                status.reasons.join("; ")
            ));
        }

        let (latex, copy) = found.latex_path(&m.path)?;
        let caption = m.name.as_deref().map(ws::escape_latex).unwrap_or_default();
        let environment = |kind: &str, label: &str, body: String| {
            format!(
                "\\begin{{{kind}}}[htbp]\n  \\centering\n  {body}\n  \\caption{{{caption}}}\n  \\label{{{label}:{id}}}\n\\end{{{kind}}}\n"
            )
        };
        let graphic = ["pdf", "png", "jpg", "jpeg", "eps"].contains(&extension(&m.path).as_str());
        let code = ["tex", "tikz", "pgf"].contains(&extension(&m.path).as_str());
        let figure = matches!(m.artifact_type.as_str(), "figure" | "spectrum");
        let mut packages: Vec<&str> = Vec::new();
        let mut inputs = Vec::new();
        let snippet = if graphic {
            packages.push("graphicx");
            environment(
                "figure",
                "fig",
                format!("\\includegraphics[width=\\linewidth]{{{latex}}}"),
            )
        } else if code {
            let content = view.text(&m.path).unwrap_or_default();
            let names = macros_in(&content);
            if m.artifact_type == "numericalResult" && !names.is_empty() {
                let name = match args["macroName"].as_str() {
                    Some(n) => names
                        .iter()
                        .find(|x| *x == n.trim_start_matches('\\'))
                        .ok_or_else(|| CoreError::not_found(format!("no value named {n}")))?,
                    None if names.len() == 1 => &names[0],
                    None => {
                        return Err(invalid("choose which value to insert")
                            .with_detail(json!({ "names": names })))
                    }
                };
                inputs.push(latex.clone());
                format!("\\{name}{{}}")
            } else {
                packages = content_packages(&content);
                let input = format!("\\input{{{latex}}}");
                if figure {
                    environment("figure", "fig", input)
                } else if m.artifact_type == "table"
                    && !content.contains("\\begin{table")
                    && !content.contains("\\begin{longtable}")
                {
                    environment("table", "tab", input)
                } else {
                    format!("{input}\n")
                }
            }
        } else {
            return Err(invalid(format!("{} cannot be put into LaTeX", m.path)));
        };
        packages.dedup();

        let root = self.root_document(found, target, &target_text);
        let root_source = root.as_deref().and_then(|r| Some((r, source(r).ok()?)));
        // A macro file already read by the target needs no second \input.
        let masked_target = uncommented(&target_text);
        let wanted: Vec<String> = inputs
            .iter()
            .filter(|i| !inputs_file(&masked_target, i))
            .cloned()
            .collect();
        let preamble = match &root_source {
            Some((path, (text, rev))) if has_document(&uncommented(text)) => {
                let edits: Vec<Value> = preamble_edits(text, &packages, &wanted)
                    .into_iter()
                    .map(|(at, insert)| {
                        let at = utf16(text, at);
                        json!({ "from": at, "to": at, "insert": insert })
                    })
                    .collect();
                json!({ "path": path, "baseRev": rev, "edits": edits })
            }
            _ => {
                if !packages.is_empty() || !wanted.is_empty() {
                    warnings.push("no preamble was found; add the lines yourself".into());
                }
                Value::Null
            }
        };

        let mut copied = Vec::new();
        if copy {
            let bytes = source_bytes(&view.bound.workspace, &m.path, &hash)?;
            self.core.with_writes_locked(project, |_| -> Result<()> {
                let mut list = links(found);
                put_copy(found, &mut list, &latex, &id, &bytes)?;
                save_links(found, &list)
            })??;
            copied.push(latex.clone());
        }
        Ok(json!({
            "artifactId": id,
            "snippet": snippet,
            "packages": packages,
            "inputs": inputs,
            "preamble": preamble,
            "copied": copied,
            "state": status.state,
            "warnings": warnings,
        }))
    }

    fn refresh(&self, project: &str) -> Result<Value> {
        let view = self.view(project)?;
        if Self::pending(&view)? {
            return Err(conflict("a publication is incomplete; nothing was copied"));
        }
        let found = &view.bound.found;
        let (mut updated, mut skipped) = (Vec::new(), Vec::new());
        self.core.with_writes_locked(project, |_| -> Result<()> {
            let mut list = links(found);
            let wanted: Vec<(String, String)> = list
                .iter()
                .map(|l| (l.path.clone(), l.artifact.clone()))
                .collect();
            for (path, id) in wanted {
                let mut copy = || -> Result<bool> {
                    let m = view.manifest(&id)?;
                    let status = &view.report.artifacts[&id];
                    if status.incomplete {
                        return Err(conflict("its generation is incomplete"));
                    }
                    let Some(hash) = &status.content_hash else {
                        return Err(CoreError::not_found("its file does not exist"));
                    };
                    if found.latex_path(&m.path)?.0 != path {
                        return Err(conflict("the artifact moved; insert it again"));
                    }
                    let bytes = source_bytes(&view.bound.workspace, &m.path, hash)?;
                    put_copy(found, &mut list, &path, &id, &bytes)
                };
                match copy() {
                    Ok(true) => updated.push(path),
                    Ok(false) => {}
                    Err(e) => skipped.push(json!({ "path": path, "reason": e.message })),
                }
            }
            if !updated.is_empty() {
                save_links(found, &list)?;
            }
            Ok(())
        })??;
        Ok(json!({ "updated": updated, "skipped": skipped }))
    }

    fn locate(&self, project: &str, args: &Value) -> Result<Value> {
        let view = self.view(project)?;
        let found = &view.bound.found;
        let links = links(found);
        let answer = |id: Option<String>, certainty: &str| {
            let id = id.filter(|id| view.catalog.artifacts.contains_key(id));
            let certainty = if id.is_some() { certainty } else { "none" };
            Ok(json!({ "artifactId": id, "certainty": certainty }))
        };
        let files = view.macro_files();
        let definer = |name: &str| {
            let mut owners = files.iter().filter(|f| f.2.iter().any(|n| n == name));
            let first = owners.next()?;
            owners.next().is_none().then_some(first)
        };
        if let Some(reference) = args["reference"].as_str() {
            return match reference.strip_prefix('\\') {
                Some(name) => answer(
                    definer(name.trim_end_matches("{}")).map(|f| f.0.to_string()),
                    "macro",
                ),
                None => answer(view.by_reference(reference, &links), "path"),
            };
        }

        let target = arg(args, "path")?;
        let position = |key: &str| {
            args[key]
                .as_u64()
                .filter(|n| *n > 0)
                .map(|n| n as usize)
                .ok_or_else(|| invalid(format!("invalid arguments: missing {key}")))
        };
        let (line, column) = (position("line")?, position("column")?);
        let text = match args["text"].as_str() {
            Some(t) => t.to_string(),
            None => fsops::decode(&read_small(&project_file(found, target)?, MAX_TEXT)?)?.0,
        };
        let masked = uncommented(&text);
        let start: usize = masked
            .split_inclusive('\n')
            .take(line - 1)
            .map(str::len)
            .sum();
        let Some(this) = masked[start..].split_inclusive('\n').next() else {
            return answer(None, "none");
        };
        let mut units = 0;
        let offset = this
            .char_indices()
            .find(|(_, c)| {
                units += c.len_utf16();
                units >= column
            })
            .map_or(this.len(), |(i, _)| i);
        let at = start + offset;
        let all = commands(&masked);
        // Commands in comments were blanked, so they are never under the cursor.
        let under = all.iter().find(|c| c.from <= at && at < c.to);
        if let Some(c) = under {
            if matches!(c.name, "includegraphics" | "input") {
                return answer(
                    c.argument.and_then(|a| view.by_reference(a, &links)),
                    "path",
                );
            }
            if let Some(file) = definer(c.name) {
                // Only if the document really reads that file.
                let read = found.latex_path(&file.1.path).ok().is_some_and(|(p, _)| {
                    let root = self.root_document(found, target, &text).and_then(|r| {
                        let bytes = read_small(&project_file(found, &r).ok()?, MAX_TEXT).ok()?;
                        Some(uncommented(&fsops::decode(&bytes).ok()?.0))
                    });
                    inputs_file(&masked, &p) || root.is_some_and(|r| inputs_file(&r, &p))
                });
                return answer(read.then(|| file.0.to_string()), "macro");
            }
        }

        // The innermost figure or table around the position, by its label.
        let environment = |kind: &str| {
            let from = masked[..at].rfind(&format!("\\begin{{{kind}"))?;
            let end = format!("\\end{{{kind}");
            let to = from + masked[from..].find(&end)? + end.len();
            (at <= to + 2).then_some((from, to))
        };
        let around = ["figure", "table"]
            .iter()
            .filter_map(|k| environment(k))
            .max_by_key(|(from, _)| *from);
        let Some((from, to)) = around else {
            return answer(None, "none");
        };
        let inside: Vec<&Command> = all
            .iter()
            .filter(|c| c.from >= from && c.from < to)
            .collect();
        let mut labelled = inside.iter().filter_map(|c| {
            let a = c.argument.filter(|_| c.name == "label")?;
            let id = a.strip_prefix("fig:").or_else(|| a.strip_prefix("tab:"))?;
            view.catalog
                .artifacts
                .contains_key(id)
                .then(|| id.to_string())
        });
        let marker = labelled.next().filter(|_| labelled.next().is_none());
        let files_read: Vec<Option<String>> = inside
            .iter()
            .filter(|c| matches!(c.name, "includegraphics" | "input"))
            .filter_map(|c| c.argument)
            .map(|a| view.by_reference(a, &links))
            .collect();
        match (marker, files_read.as_slice()) {
            // A label over some other file is not evidence.
            (Some(m), read) => {
                let agrees = read.iter().all(|r| r.as_ref() == Some(&m));
                answer(agrees.then_some(m), "marker")
            }
            (None, [Some(only)]) => answer(Some(only.clone()), "path"),
            _ => answer(None, "none"),
        }
    }

    fn init(&self, project: &str, name: Option<&str>) -> Result<Value> {
        if let Some(found) = self.find(project)? {
            if !found.prefix.is_empty() {
                return Err(CoreError::new(
                    Code::Exists,
                    "a folder above this project is already a workspace",
                ));
            }
        }
        let root = self.project_root(project)?;
        let settings = ws::WorkspaceConfig {
            name: name.map(str::to_string),
            ..Default::default()
        };
        self.core.with_writes_locked(project, |_| {
            ws::Workspace::init(&root, settings)
                .map(drop)
                .map_err(convert)
        })??;
        lock(&self.bound).remove(project);
        self.status(project)
    }

    fn register(&self, project: &str, args: &Value) -> Result<Value> {
        let id = arg(args, "artifactId")?;
        let kind = arg(args, "type")?;
        let path = arg(args, "path")?;
        let bound = self.bind(project)?;
        paths::check_relative(path)?;
        let rel = match bound.found.prefix.as_str() {
            "" => path.to_string(),
            prefix => format!("{prefix}/{path}"),
        };
        let mut manifest = ws::Manifest::new(id, kind, &rel);
        manifest.name = args["name"].as_str().map(str::to_string);
        if let Some(list) = args["dependencies"].as_array() {
            manifest.dependencies = list
                .iter()
                .map(|d| d.as_str().map(str::to_string))
                .collect::<Option<_>>()
                .ok_or_else(|| invalid("dependencies must be artifact ids"))?;
        }
        bound.workspace.register(manifest).map_err(convert)?;
        self.artifact(project, id)
    }
}
