//! Change impact analysis and claim-to-evidence links for a research
//! workspace, shared by both applications. The contract is
//! `docs/architecture/impact.md`.

mod claims;
mod evidence;
pub mod latex;
mod manuscript;
mod report;

use std::collections::BTreeMap;

use litcius_workspace as ws;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

pub use manuscript::Occurrence;

/// The operations; applications prefix their names.
pub const OPERATIONS: [&str; 7] = [
    "impact",
    "claims",
    "claimCreate",
    "claimReanchor",
    "claimRemove",
    "claimReview",
    "audit",
];

/// Those of [`OPERATIONS`] that write nothing.
pub const READ_ONLY: [&str; 3] = ["impact", "claims", "audit"];

pub(crate) struct Context<'a> {
    workspace: &'a ws::Workspace,
    catalog: &'a ws::Catalog,
    report: &'a ws::Report,
    /// Unsaved editor contents by workspace path.
    buffers: BTreeMap<String, String>,
}

fn invalid(message: impl std::fmt::Display) -> ws::Error {
    ws::Error {
        code: ws::Code::InvalidInput,
        message: format!("invalid arguments: {message}"),
    }
}

fn args<T: DeserializeOwned>(value: &Value) -> ws::Result<T> {
    serde_json::from_value(value.clone()).map_err(invalid)
}

fn text<'a>(value: &'a Value, key: &str) -> ws::Result<&'a str> {
    value[key]
        .as_str()
        .ok_or_else(|| invalid(format!("missing {key}")))
}

/// Runs one of [`OPERATIONS`]. Paths in `arguments` and results are relative
/// to the workspace root.
pub fn run(workspace: &ws::Workspace, operation: &str, arguments: &Value) -> ws::Result<Value> {
    let catalog = workspace.load()?;
    let report = workspace.status()?;
    let buffers = match &arguments["buffers"] {
        Value::Null => BTreeMap::new(),
        given => args(given)?,
    };
    let context = Context {
        workspace,
        catalog: &catalog,
        report: &report,
        buffers,
    };
    match operation {
        "impact" => report::impact(&context, args(&arguments["changed"])?),
        "claims" => {
            let manuscript = manuscript::Manuscript::read(workspace, &catalog, &context.buffers);
            let problems: Vec<Value> = workspace
                .claims()?
                .1
                .into_iter()
                .chain(workspace.events()?.1)
                .map(|p| json!({ "path": p.path, "message": p.message }))
                .collect();
            Ok(json!({ "claims": claims::list(&context, &manuscript)?, "problems": problems }))
        }
        "claimCreate" => claims::create(&context, args(arguments)?),
        "claimReanchor" => claims::reanchor(&context, args(arguments)?),
        "claimRemove" => claims::remove(&context, text(arguments, "claimId")?),
        "claimReview" => claims::review(
            &context,
            text(arguments, "claimId")?,
            text(arguments, "stateHash")?,
        ),
        "audit" => Ok(json!({ "events": workspace.events()?.0 })),
        _ => Err(ws::Error {
            code: ws::Code::NotFound,
            message: format!("unknown operation {operation:?}"),
        }),
    }
}
