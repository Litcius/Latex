//! Making, checking and restoring snapshots. Nothing here replaces a file.

use std::collections::{BTreeMap, BTreeSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use litcius_workspace as ws;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::state::{self, Artifact, File, State};
use crate::{error, invalid, io};

const RECORD: &str = "snapshot.json";
const SUMS: &str = "checksums.sha256";
/// The folder of a snapshot holding the files, under their workspace paths.
pub const FILES: &str = "files";
const MAX_RECORD: u64 = 64 << 20;
const STORE_LIMIT: u64 = 256 << 20;

/// `snapshot.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub schema_version: String,
    pub name: String,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub(crate) files: Vec<File>,
    pub(crate) artifacts: Vec<Artifact>,
    pub claims: Vec<Value>,
    /// Programs and libraries recorded as having produced the results.
    pub software: Vec<String>,
    /// What was not in order when it was made.
    pub warnings: Vec<String>,
}

impl Record {
    pub(crate) fn state(&self) -> State {
        State {
            files: self
                .files
                .iter()
                .map(|f| (f.path.clone(), f.clone()))
                .collect(),
            artifacts: self
                .artifacts
                .iter()
                .map(|a| (a.artifact_id.clone(), a.clone()))
                .collect(),
            claims: self
                .claims
                .iter()
                .filter_map(|c| Some((c["claimId"].as_str()?.to_string(), c.clone())))
                .collect(),
            software: self.software.iter().cloned().collect(),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Create {
    name: String,
    #[serde(default)]
    note: Option<String>,
    /// `include` (default) or `hashOnly`, for data that may not be copied.
    #[serde(default)]
    datasets: Option<String>,
    #[serde(default)]
    max_stored_bytes: Option<u64>,
}

fn folder(workspace: &ws::Workspace) -> ws::Result<PathBuf> {
    let dir = &workspace.config().directories.snapshots;
    if dir == "." {
        return Err(invalid("snapshots need a folder of their own"));
    }
    workspace.resolve(dir)
}

pub(crate) fn directory(workspace: &ws::Workspace, name: &str) -> ws::Result<PathBuf> {
    ws::check_id(name)?;
    let dir = &workspace.config().directories.snapshots;
    folder(workspace)?;
    workspace.resolve(&format!("{dir}/{name}"))
}

fn write_new(path: &Path, bytes: &[u8]) -> ws::Result<()> {
    let what = path.display().to_string();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(io(&what))?;
    }
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(io(&what))?;
    file.write_all(bytes).map_err(io(&what))?;
    file.sync_all().map_err(io(&what))
}

/// The bytes of a regular file, `None` if it is absent, a link or too large.
pub(crate) fn bytes(path: &Path, max: u64) -> Option<Vec<u8>> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.len() > max {
        return None;
    }
    let mut out = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(max)
        .read_to_end(&mut out)
        .ok()?;
    Some(out)
}

pub(crate) fn load(workspace: &ws::Workspace, name: &str) -> ws::Result<Record> {
    let path = directory(workspace, name)?.join(RECORD);
    let found = bytes(&path, MAX_RECORD)
        .ok_or_else(|| error(ws::Code::NotFound, format!("there is no snapshot {name}")))?;
    let record: Record = serde_json::from_slice(&found)
        .map_err(|e| invalid(format!("the record of {name} is not readable: {e}")))?;
    // A snapshot may come from elsewhere.
    if let Some(bad) = record.files.iter().find(|f| !state::safe(&f.path)) {
        return Err(invalid(format!(
            "the snapshot names an unsafe path {:?}",
            bad.path
        )));
    }
    Ok(record)
}

pub(crate) fn create(workspace: &ws::Workspace, a: Create) -> ws::Result<Value> {
    if !workspace.is_initialized() || workspace.is_read_only() {
        return Err(error(ws::Code::Conflict, "this workspace is read-only"));
    }
    if workspace.publication_pending()? {
        return Err(error(
            ws::Code::Conflict,
            "an interrupted publication has to be recovered first",
        ));
    }
    let hash_only = match a.datasets.as_deref() {
        None | Some("include") => false,
        Some("hashOnly") => true,
        Some(_) => return Err(invalid("datasets is \"include\" or \"hashOnly\"")),
    };
    let limit = a.max_stored_bytes.unwrap_or(STORE_LIMIT).min(STORE_LIMIT);
    let target = directory(workspace, &a.name)?;
    if target.exists() {
        return Err(error(
            ws::Code::Conflict,
            format!("the snapshot {} already exists and is not changed", a.name),
        ));
    }
    let catalog = workspace.load()?;
    let recorded = state::recorded(workspace, &catalog)?;
    let mut warnings: Vec<String> = recorded
        .artifacts
        .values()
        .filter(|x| !["current", "unknown", "frozen"].contains(&x.state.as_str()))
        .map(|x| format!("{} was {} when it was recorded", x.artifact_id, x.state))
        .collect();
    let partial = folder(workspace)?.join(format!(".partial-{}-{}", a.name, std::process::id()));
    let result = (|| {
        let mut files = Vec::new();
        let mut sums = String::new();
        for (path, role) in state::paths(workspace, &catalog)? {
            let full = state::source(workspace, &path)?;
            let size = std::fs::metadata(&full).map_err(io(&path))?.len();
            let withheld = hash_only && role == "dataset";
            let stored = !withheld && size <= limit;
            let sha256 = if stored {
                let content = bytes(&full, limit)
                    .ok_or_else(|| error(ws::Code::Conflict, format!("{path} cannot be read")))?;
                let sha256 = ws::hash_bytes(&content);
                write_new(&partial.join(FILES).join(&path), &content)?;
                sums.push_str(&format!("{}  {FILES}/{path}\n", &sha256[7..]));
                sha256
            } else {
                warnings.push(format!(
                    "the bytes of {path} are not kept, only their hash; reproducing needs the original"
                ));
                state::hash(workspace, &path, &full)?
            };
            files.push(File {
                path,
                sha256,
                size,
                role,
                stored,
            });
        }
        let mut event = ws::AuditEvent::new("snapshotCreated");
        let record = Record {
            schema_version: ws::SCHEMA_VERSION.into(),
            name: a.name.clone(),
            created_at: event.at.clone(),
            note: a.note.clone(),
            files,
            artifacts: recorded.artifacts.values().cloned().collect(),
            claims: recorded.claims.values().cloned().collect(),
            software: recorded.software.iter().cloned().collect(),
            warnings,
        };
        let value = serde_json::to_value(&record).map_err(|e| invalid(e.to_string()))?;
        let content = ws::canonical(&value);
        write_new(&partial.join(RECORD), &content)?;
        sums.push_str(&format!("{}  {RECORD}\n", &ws::hash_bytes(&content)[7..]));
        write_new(&partial.join(SUMS), sums.as_bytes())?;
        // Fails rather than replacing a snapshot made meanwhile.
        std::fs::rename(&partial, &target).map_err(io(&a.name))?;
        let checksums = ws::hash_bytes(sums.as_bytes());
        event.extra.insert("snapshot".into(), a.name.clone().into());
        event
            .extra
            .insert("checksums".into(), checksums.clone().into());
        workspace.append_event(&event)?;
        Ok(json!({
            "name": a.name, "createdAt": record.created_at, "checksums": checksums,
            "files": record.files.len(),
            "notKept": record.files.iter().filter(|f| !f.stored).map(|f| &f.path).collect::<Vec<_>>(),
            "warnings": record.warnings,
        }))
    })();
    let _ = std::fs::remove_dir_all(&partial);
    result
}

pub(crate) fn list(workspace: &ws::Workspace) -> ws::Result<Value> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(folder(workspace)?)
        .into_iter()
        .flatten()
        .flatten()
    {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.starts_with('.') || !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        found.push(match load(workspace, &name) {
            Ok(r) => json!({ "name": name, "createdAt": r.created_at, "note": r.note,
                             "files": r.files.len(), "warnings": r.warnings.len() }),
            Err(e) => json!({ "name": name, "problem": e.message }),
        });
    }
    found.sort_by_key(|v| {
        (
            v["createdAt"].as_str().map(str::to_string),
            v["name"].to_string(),
        )
    });
    Ok(json!({ "snapshots": found }))
}

fn sums(dir: &Path) -> Option<(String, BTreeMap<String, String>)> {
    let content = bytes(&dir.join(SUMS), MAX_RECORD)?;
    let text = String::from_utf8(content).ok()?;
    let listed = text
        .lines()
        .filter_map(|l| l.split_once("  "))
        .map(|(hash, path)| (path.to_string(), format!("sha256:{hash}")))
        .collect();
    Some((ws::hash_bytes(text.as_bytes()), listed))
}

fn files_under(dir: &Path, rel: &str, out: &mut BTreeSet<String>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = format!("{rel}/{}", entry.file_name().to_string_lossy());
        if entry.file_type().is_ok_and(|t| t.is_dir()) && out.len() < 20_000 {
            files_under(&entry.path(), &name, out);
        } else {
            out.insert(name);
        }
    }
}

struct Checked {
    record: Record,
    problems: Vec<Value>,
    /// `matches`, `differs` or `notRecorded`: the list against the activity log.
    logged: &'static str,
}

fn check(workspace: &ws::Workspace, name: &str) -> ws::Result<Checked> {
    let dir = directory(workspace, name)?;
    let record = load(workspace, name)?;
    let (list_hash, mut listed) = sums(&dir).unwrap_or_default();
    let mut problems = Vec::new();
    let mut problem = |path: &str, what: &str| {
        problems.push(json!({ "path": path, "problem": what }));
    };
    let mut expected: Vec<(String, Option<&str>)> = vec![(RECORD.into(), None)];
    for f in record.files.iter().filter(|f| f.stored) {
        expected.push((format!("{FILES}/{}", f.path), Some(&f.sha256)));
    }
    let mut present = BTreeSet::new();
    files_under(&dir.join(FILES), FILES, &mut present);
    for (path, hash) in expected {
        present.remove(&path);
        let Some(sum) = listed.remove(&path) else {
            problem(&path, "notListed");
            continue;
        };
        match bytes(&dir.join(&path), STORE_LIMIT.max(MAX_RECORD)) {
            None => problem(&path, "missing"),
            Some(content) => {
                let now = ws::hash_bytes(&content);
                if now != sum || hash.is_some_and(|h| h != now) {
                    problem(&path, "changed");
                }
            }
        }
    }
    for path in listed.keys() {
        problem(path, "missing");
    }
    for path in present {
        problem(&path, "added");
    }
    let logged = workspace
        .events()?
        .0
        .iter()
        .rev()
        .find(|e| e.kind == "snapshotCreated" && e.extra.get("snapshot") == Some(&json!(name)))
        .and_then(|e| e.extra.get("checksums")?.as_str().map(|s| s == list_hash));
    Ok(Checked {
        record,
        problems,
        logged: match logged {
            Some(true) => "matches",
            Some(false) => "differs",
            None => "notRecorded",
        },
    })
}

/// Whether the workspace still holds the bytes of a file that was not kept.
fn still_there(workspace: &ws::Workspace, file: &File) -> Option<PathBuf> {
    let full = state::source(workspace, &file.path).ok()?;
    let now = state::hash(workspace, &file.path, &full).ok()?;
    (now == file.sha256).then_some(full)
}

pub(crate) fn verify(workspace: &ws::Workspace, name: &str) -> ws::Result<Value> {
    let c = check(workspace, name)?;
    let not_kept: Vec<Value> = c
        .record
        .files
        .iter()
        .filter(|f| !f.stored)
        .map(|f| {
            json!({ "path": f.path, "sha256": f.sha256,
                    "available": still_there(workspace, f).is_some() })
        })
        .collect();
    Ok(json!({
        "name": name, "intact": c.problems.is_empty() && c.logged != "differs",
        "problems": c.problems, "activityLog": c.logged, "notKept": not_kept,
    }))
}

pub(crate) fn restore(
    workspace: &ws::Workspace,
    name: &str,
    destination: &Path,
) -> ws::Result<Value> {
    if !destination.is_absolute() {
        return Err(invalid("the destination must be an absolute path"));
    }
    let what = destination.display().to_string();
    let taken = std::fs::read_dir(destination).is_ok_and(|mut d| d.next().is_some())
        || destination.is_file();
    if taken {
        return Err(error(
            ws::Code::Conflict,
            "choose a new or empty folder; restoring never replaces files",
        ));
    }
    let c = check(workspace, name)?;
    if !c.problems.is_empty() || c.logged == "differs" {
        return Err(error(
            ws::Code::Conflict,
            format!("the snapshot {name} is damaged; verify it to see how"),
        ));
    }
    if destination.starts_with(workspace.root()) {
        return Err(invalid("restore to a folder outside this workspace"));
    }
    std::fs::create_dir_all(destination).map_err(io(&what))?;
    let real = destination.canonicalize().map_err(io(&what))?;
    if real.starts_with(workspace.root().canonicalize().map_err(io("."))?) {
        return Err(invalid("restore to a folder outside this workspace"));
    }
    let dir = directory(workspace, name)?.join(FILES);
    let (mut restored, mut from_workspace, mut missing) = (0, Vec::new(), Vec::new());
    for file in &c.record.files {
        let source = if file.stored {
            Some(dir.join(&file.path))
        } else {
            still_there(workspace, file)
        };
        let content = source.and_then(|p| std::fs::read(p).ok());
        match content.filter(|b| ws::hash_bytes(b) == file.sha256) {
            Some(content) => {
                write_new(&real.join(&file.path), &content)?;
                restored += 1;
                if !file.stored {
                    from_workspace.push(&file.path);
                }
            }
            None => missing.push(&file.path),
        }
    }
    Ok(json!({
        "destination": real, "restored": restored,
        "takenFromWorkspace": from_workspace, "missing": missing,
    }))
}
