//! The application's own data: the chosen interpreter, recent workspaces and
//! the large tables the user of this machine confirmed.
//! Never stored in a workspace.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use time::format_description::well_known::Rfc3339;

use crate::error::{invalid, Result};

const RECENT: &str = "recent.json";
const SETTINGS: &str = "settings.json";
const KEPT: usize = 20;
const LARGE: &str = "large-tables.json";

fn read(path: &Path) -> Value {
    std::fs::metadata(path)
        .ok()
        .filter(|m| m.is_file() && m.len() <= 1 << 20)
        .and_then(|_| std::fs::read(path).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(Value::Null)
}

fn write(dir: &Path, name: &str, value: &Value) -> Result<()> {
    std::fs::create_dir_all(dir)?;
    let temp = dir.join(format!("{name}.{}.tmp", std::process::id()));
    std::fs::write(&temp, litcius_workspace::canonical(value))?;
    std::fs::rename(&temp, dir.join(name))?;
    Ok(())
}

/// An absolute file whose name says it is Python, so that this setting cannot
/// be used to start some other program.
pub(crate) fn interpreter(path: &str) -> Result<PathBuf> {
    let path = PathBuf::from(path);
    let named = path
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.to_ascii_lowercase().starts_with("python"));
    if !path.is_absolute() || !path.is_file() || !named {
        return Err(invalid("choose a Python interpreter (python or python3)"));
    }
    Ok(path)
}

pub(crate) fn python(dir: &Path) -> Option<PathBuf> {
    interpreter(read(&dir.join(SETTINGS))["python"].as_str()?).ok()
}

/// Confirmed cell counts by the SHA-256 of the data file.
pub(crate) fn confirmed(dir: &Path) -> std::collections::BTreeMap<String, u64> {
    serde_json::from_value(read(&dir.join(LARGE))).unwrap_or_default()
}

pub(crate) fn save_confirmed(
    dir: &Path,
    tables: &std::collections::BTreeMap<String, u64>,
) -> Result<()> {
    write(dir, LARGE, &json!(tables))
}

pub(crate) fn save_python(dir: &Path, python: Option<&Path>) -> Result<()> {
    write(dir, SETTINGS, &json!({ "python": python }))
}

fn list(dir: &Path) -> Vec<Value> {
    read(&dir.join(RECENT))
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|e| e["root"].is_string() && e["name"].is_string())
        .collect()
}

pub(crate) fn recent(dir: Option<&Path>) -> Value {
    dir.map(list).unwrap_or_default().into()
}

pub(crate) fn remember(dir: &Path, root: &Path, name: Option<String>) -> Result<()> {
    let name = name.unwrap_or_else(|| {
        root.file_name()
            .map_or_else(String::new, |n| n.to_string_lossy().into_owned())
    });
    let opened = time::OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .unwrap_or_default();
    let root = root.to_string_lossy();
    let mut entries = list(dir);
    entries.retain(|e| e["root"] != root.as_ref());
    entries.insert(0, json!({ "root": root, "name": name, "openedAt": opened }));
    entries.truncate(KEPT);
    write(dir, RECENT, &entries.into())
}

pub(crate) fn forget(dir: Option<&Path>, root: &Path) -> Result<()> {
    let Some(dir) = dir else { return Ok(()) };
    let mut entries = list(dir);
    entries.retain(|e| e["root"] != root.to_string_lossy().as_ref());
    write(dir, RECENT, &entries.into())
}
