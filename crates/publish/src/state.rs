//! What belongs to the research state: the files and what is recorded about
//! them. Both a snapshot and the workspace now are described this way.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use litcius_workspace as ws;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{error, io};

const MAX_FILES: usize = 10_000;
const MAX_DEPTH: usize = 12;

/// Outputs of compiling that say nothing the sources do not.
const BUILD: [&str; 11] = [
    ".aux",
    ".log",
    ".out",
    ".toc",
    ".lof",
    ".lot",
    ".fls",
    ".fdb_latexmk",
    ".synctex.gz",
    ".blg",
    ".tmp",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct File {
    pub path: String,
    pub sha256: String,
    pub size: u64,
    /// `dataset`, `analysis`, `figure`, `table`, `value`, `manuscript`,
    /// `supplementary`, `record` or `other`.
    pub role: String,
    /// Whether the snapshot holds the bytes, or only their hash.
    pub stored: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    pub artifact_id: String,
    #[serde(rename = "type")]
    pub artifact_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub path: String,
    pub dependencies: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub configuration: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generator: Option<Value>,
    /// Its state when it was recorded.
    pub state: String,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct State {
    pub files: BTreeMap<String, File>,
    pub artifacts: BTreeMap<String, Artifact>,
    pub claims: BTreeMap<String, Value>,
    pub software: BTreeSet<String>,
}

fn is_build(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    BUILD.iter().any(|e| name.ends_with(e))
}

fn walk(
    workspace: &ws::Workspace,
    rel: &str,
    depth: usize,
    out: &mut BTreeSet<String>,
) -> ws::Result<()> {
    let dir = if rel == "." {
        workspace.root().to_path_buf()
    } else {
        workspace.resolve(rel)?
    };
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(io(rel)(e)),
    };
    for entry in entries {
        let entry = entry.map_err(io(rel))?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let kind = entry.file_type().map_err(io(rel))?;
        let child = if rel == "." {
            name.clone()
        } else {
            format!("{rel}/{name}")
        };
        if name.starts_with('.') {
            continue;
        }
        // Links are neither files nor folders here, so none is followed.
        if kind.is_dir() && depth < MAX_DEPTH {
            walk(workspace, &child, depth + 1, out)?;
        } else if kind.is_file() && !is_build(&name) {
            if out.len() >= MAX_FILES {
                return Err(error(ws::Code::InvalidInput, "too many files to record"));
            }
            out.insert(child);
        }
    }
    Ok(())
}

/// Whether a path from a record can be joined to a folder without leaving it.
pub(crate) fn safe(path: &str) -> bool {
    match path.strip_prefix(".litcius/") {
        Some(rest) => ws::check_relative(rest).is_ok(),
        None => ws::check_relative(path).is_ok(),
    }
}

/// The file of a recorded path in the workspace. The workspace's own records
/// are under `.litcius`, which `resolve` refuses.
pub(crate) fn source(workspace: &ws::Workspace, path: &str) -> ws::Result<PathBuf> {
    if !safe(path) {
        return Err(error(
            ws::Code::InvalidPath,
            format!("unsafe path {path:?}"),
        ));
    }
    if !path.starts_with(".litcius/") {
        return workspace.resolve(path);
    }
    let mut full = workspace.root().to_path_buf();
    for part in path.split('/') {
        full.push(part);
        if std::fs::symlink_metadata(&full).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err(error(
                ws::Code::InvalidPath,
                ".litcius must not contain links",
            ));
        }
    }
    Ok(full)
}

/// Every path that belongs to the research state, with its role.
pub(crate) fn paths(
    workspace: &ws::Workspace,
    catalog: &ws::Catalog,
) -> ws::Result<BTreeMap<String, String>> {
    let dirs = &workspace.config().directories;
    let mut out = BTreeMap::new();
    for (dir, role) in [
        (&dirs.manuscript, "manuscript"),
        (&dirs.supplementary, "supplementary"),
        (&dirs.raw_data, "dataset"),
        (&dirs.processed_data, "dataset"),
        (&dirs.metadata, "dataset"),
        (&dirs.pipelines, "analysis"),
        (&dirs.models, "analysis"),
        (&dirs.scripts, "analysis"),
        (&dirs.notebooks, "analysis"),
        (&dirs.figures, "figure"),
        (&dirs.tables, "table"),
        (&dirs.values, "value"),
        (&dirs.manifests, "record"),
        (&dirs.documentation, "other"),
    ] {
        // A folder that is the whole workspace would take in everything.
        if dir != "." {
            let mut found = BTreeSet::new();
            walk(workspace, dir, 0, &mut found)?;
            out.extend(found.into_iter().map(|p| (p, role.to_string())));
        }
    }
    // A manuscript at the root.
    for entry in std::fs::read_dir(workspace.root()).map_err(io("."))? {
        let entry = entry.map_err(io("."))?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let paper = [".tex", ".bib", ".cls", ".sty", ".bst", ".pdf"]
            .iter()
            .any(|e| name.ends_with(e));
        if paper && entry.file_type().map_err(io("."))?.is_file() {
            out.insert(name, "manuscript".into());
        }
    }
    for internal in ["workspace", "dependencies", "settings", "project"] {
        let rel = format!(".litcius/{internal}.json");
        if source(workspace, &rel)?.is_file() {
            out.insert(rel, "record".into());
        }
    }
    // Claims and the activity log travel with the state they describe.
    for folder in ["claims", "audit"] {
        let rel = format!(".litcius/{folder}");
        let dir = source(workspace, &rel)?;
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            if let Ok(name) = entry.file_name().into_string() {
                if name.ends_with(".json") && entry.file_type().is_ok_and(|t| t.is_file()) {
                    out.insert(format!("{rel}/{name}"), "record".into());
                }
            }
        }
    }
    for m in catalog.artifacts.values() {
        let role = match m.value.artifact_type.as_str() {
            "rawDataset" | "processedDataset" => "dataset",
            "analysisConfiguration" => "analysis",
            "figure" => "figure",
            "table" => "table",
            "numericalResult" | "statisticalModel" => "value",
            _ => "other",
        };
        if workspace.resolve(&m.value.path)?.is_file() {
            out.entry(m.value.path.clone())
                .or_insert_with(|| role.into());
        }
    }
    Ok(out)
}

/// Artifacts, claims and software as recorded now.
pub(crate) fn recorded(workspace: &ws::Workspace, catalog: &ws::Catalog) -> ws::Result<State> {
    let status = workspace.status()?;
    let mut state = State::default();
    for (id, m) in &catalog.artifacts {
        let m = &m.value;
        let generation = m.generation.as_ref();
        let configuration = generation.and_then(|g| g.configuration.as_ref());
        let generator = generation.and_then(|g| g.generator.as_ref());
        if let Some(g) = generator {
            state.software.insert(format!(
                "{} {}",
                g.name,
                g.version.as_deref().unwrap_or("?")
            ));
        }
        let libraries = configuration.and_then(|c| c.get("libraries")?.as_object());
        for (name, version) in libraries.into_iter().flatten() {
            let version = version
                .as_str()
                .map_or_else(|| version.to_string(), Into::into);
            state.software.insert(format!("{name} {version}"));
        }
        let word = status
            .artifacts
            .get(id)
            .and_then(|s| serde_json::to_value(s.state).ok())
            .and_then(|v| v.as_str().map(str::to_string));
        state.artifacts.insert(
            id.clone(),
            Artifact {
                artifact_id: id.clone(),
                artifact_type: m.artifact_type.clone(),
                name: m.name.clone(),
                path: m.path.clone(),
                dependencies: m.dependencies.clone(),
                configuration: configuration.and_then(|c| serde_json::to_value(c).ok()),
                generator: generator.and_then(|g| serde_json::to_value(g).ok()),
                state: word.unwrap_or_else(|| "unknown".into()),
            },
        );
    }
    for claim in workspace.claims()?.0 {
        let value =
            serde_json::to_value(&claim.value).map_err(|e| crate::invalid(e.to_string()))?;
        state.claims.insert(claim.value.claim_id.clone(), value);
    }
    Ok(state)
}

/// The content hash of a file of the workspace, not holding large files.
pub(crate) fn hash(
    workspace: &ws::Workspace,
    path: &str,
    full: &std::path::Path,
) -> ws::Result<String> {
    if path.starts_with(".litcius/") {
        return Ok(ws::hash_bytes(&std::fs::read(full).map_err(io(path))?));
    }
    workspace
        .hash_file(path)?
        .ok_or_else(|| error(ws::Code::NotFound, format!("{path} is missing")))
}

/// The workspace as it is now.
pub(crate) fn current(workspace: &ws::Workspace) -> ws::Result<State> {
    let catalog = workspace.load()?;
    let mut state = recorded(workspace, &catalog)?;
    for (path, role) in paths(workspace, &catalog)? {
        let full = source(workspace, &path)?;
        let size = std::fs::metadata(&full).map_err(io(&path))?.len();
        let sha256 = hash(workspace, &path, &full)?;
        state.files.insert(
            path.clone(),
            File {
                path,
                sha256,
                size,
                role,
                stored: true,
            },
        );
    }
    Ok(state)
}
