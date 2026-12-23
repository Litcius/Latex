//! Publication snapshots and the research diff. A snapshot is a folder of
//! ordinary files under `<snapshots>/<name>/` with a `sha256sum` list; it is
//! never written again after it is made. The contract is
//! `docs/architecture/publication.md`.

mod diff;
mod snapshot;
mod state;
mod validate;

use std::path::PathBuf;

use litcius_workspace as ws;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

/// The operations; applications prefix their names.
pub const OPERATIONS: [&str; 7] = [
    "snapshots",
    "snapshotCreate",
    "snapshot",
    "snapshotVerify",
    "snapshotRestore",
    "diff",
    "validate",
];
/// Those of [`OPERATIONS`] that write nothing.
pub const READ_ONLY: [&str; 5] = [
    "snapshots",
    "snapshot",
    "snapshotVerify",
    "diff",
    "validate",
];

pub use snapshot::{Record, FILES};

pub(crate) fn error(code: ws::Code, message: impl Into<String>) -> ws::Error {
    ws::Error {
        code,
        message: message.into(),
    }
}

pub(crate) fn invalid(message: impl Into<String>) -> ws::Error {
    error(ws::Code::InvalidInput, message)
}

pub(crate) fn io(what: &str) -> impl Fn(std::io::Error) -> ws::Error + '_ {
    move |e| error(ws::Code::Io, format!("{what}: {e}"))
}

fn args<T: DeserializeOwned>(value: &Value) -> ws::Result<T> {
    serde_json::from_value(value.clone()).map_err(|e| invalid(format!("invalid arguments: {e}")))
}

fn text<'a>(value: &'a Value, key: &str) -> ws::Result<&'a str> {
    value[key]
        .as_str()
        .ok_or_else(|| invalid(format!("invalid arguments: missing {key}")))
}

/// Runs one of [`OPERATIONS`].
pub fn run(workspace: &ws::Workspace, operation: &str, arguments: &Value) -> ws::Result<Value> {
    match operation {
        "snapshots" => snapshot::list(workspace),
        "validate" => validate::validate(workspace),
        "snapshotCreate" => snapshot::create(workspace, args(arguments)?),
        "snapshot" => {
            let record = snapshot::load(workspace, text(arguments, "name")?)?;
            serde_json::to_value(record).map_err(|e| invalid(e.to_string()))
        }
        "snapshotVerify" => snapshot::verify(workspace, text(arguments, "name")?),
        "snapshotRestore" => snapshot::restore(
            workspace,
            text(arguments, "name")?,
            &PathBuf::from(text(arguments, "destination")?),
        ),
        "diff" => {
            let to = arguments["to"].as_str();
            diff::diff(workspace, text(arguments, "from")?, to)
        }
        _ => Err(error(
            ws::Code::NotFound,
            format!("unknown operation {operation:?}"),
        )),
    }
    .map(|v| if v.is_null() { json!({}) } else { v })
}
