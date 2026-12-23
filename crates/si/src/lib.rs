//! Supporting Information: an ordinary LaTeX document whose marked regions are
//! written from what the workspace records. Text outside the regions, and
//! regions the user edited, are kept. The contract is
//! `docs/architecture/supporting-information.md`.

mod facts;
mod merge;

use std::io::Read;

use litcius_workspace as ws;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The operations; applications prefix their names.
pub const OPERATIONS: [&str; 3] = ["si", "siSave", "siGenerate"];
/// Those of [`OPERATIONS`] that write nothing.
pub const READ_ONLY: [&str; 1] = ["si"];

const ARTIFACT: &str = "supporting-information";
const REFS_ARTIFACT: &str = "supporting-information-refs";
const MAX_TEXT: u64 = 4 << 20;

const KINDS: [&str; 9] = [
    "experiment",
    "datasets",
    "processing",
    "analysis",
    "figures",
    "tables",
    "uncertainty",
    "reproducibility",
    "references",
];

/// What the user chose to include, `<supplementary>/si.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub schema_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// In document order.
    pub sections: Vec<Section>,
    /// A `.bib` file relative to the workspace root, and the style.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bibliography: Option<Bibliography>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Section {
    pub id: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Absent: every artifact of the kind, including later ones.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artifacts: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Bibliography {
    pub file: String,
    #[serde(default)]
    pub style: Option<String>,
}

fn error(code: ws::Code, message: impl Into<String>) -> ws::Error {
    ws::Error {
        code,
        message: message.into(),
    }
}

fn invalid(message: impl Into<String>) -> ws::Error {
    error(ws::Code::InvalidInput, message)
}

fn default_plan() -> Plan {
    Plan {
        schema_version: ws::SCHEMA_VERSION.into(),
        title: None,
        sections: KINDS
            .iter()
            .filter(|k| **k != "references")
            .map(|k| Section {
                id: (*k).into(),
                kind: (*k).into(),
                title: None,
                artifacts: None,
            })
            .collect(),
        bibliography: None,
    }
}

fn check(plan: &Plan) -> ws::Result<()> {
    let mut seen = std::collections::BTreeSet::new();
    for section in &plan.sections {
        ws::check_id(&section.id)?;
        if !seen.insert(&section.id) {
            return Err(invalid(format!("section {} is listed twice", section.id)));
        }
        if !KINDS.contains(&section.kind.as_str()) {
            return Err(invalid(format!("unknown section kind {:?}", section.kind)));
        }
    }
    if let Some(b) = &plan.bibliography {
        let style = b.style.as_deref().unwrap_or("unsrt");
        let plain = |s: &str| {
            !s.contains(['%', '#', '{', '}', '\\', '^', '~', '$', '"']) && !s.starts_with('/')
        };
        if !plain(&b.file) || !plain(style) || b.file.contains("..") {
            return Err(invalid("the bibliography cannot be written in LaTeX"));
        }
    }
    Ok(())
}

struct Paths {
    plan: String,
    document: String,
    refs: String,
}

fn paths(workspace: &ws::Workspace) -> Paths {
    let dir = &workspace.config().directories.supplementary;
    let at = |name: &str| match dir.as_str() {
        "." => name.to_string(),
        dir => format!("{dir}/{name}"),
    };
    Paths {
        plan: at("si.json"),
        document: at("si.tex"),
        refs: at("si-refs.tex"),
    }
}

/// A bounded UTF-8 file of the workspace, or `None` if there is none.
fn read(workspace: &ws::Workspace, rel: &str) -> ws::Result<Option<String>> {
    let path = workspace.resolve(rel)?;
    let io = |e: std::io::Error| error(ws::Code::Io, format!("{rel}: {e}"));
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io(e)),
    };
    let mut text = String::new();
    file.take(MAX_TEXT + 1)
        .read_to_string(&mut text)
        .map_err(io)?;
    if text.len() as u64 > MAX_TEXT {
        return Err(invalid(format!("{rel} is too large")));
    }
    Ok(Some(text))
}

fn load_plan(workspace: &ws::Workspace) -> ws::Result<Plan> {
    let Some(text) = read(workspace, &paths(workspace).plan)? else {
        return Ok(default_plan());
    };
    let plan: Plan = serde_json::from_str(&text)
        .map_err(|e| invalid(format!("the Supporting Information plan: {e}")))?;
    check(&plan)?;
    Ok(plan)
}

/// Runs one of [`OPERATIONS`].
pub fn run(workspace: &ws::Workspace, operation: &str, arguments: &Value) -> ws::Result<Value> {
    match operation {
        "si" => {
            let plan = load_plan(workspace)?;
            let built = build(workspace, &plan, &[])?;
            Ok(built.report(workspace, &plan))
        }
        "siSave" => {
            writable(workspace)?;
            let plan: Plan = serde_json::from_value(arguments["plan"].clone())
                .map_err(|e| invalid(format!("invalid arguments: plan: {e}")))?;
            check(&plan)?;
            let rel = paths(workspace).plan;
            let value = serde_json::to_value(&plan).map_err(|e| invalid(e.to_string()))?;
            write_atomic(workspace, &rel, &ws::canonical(&value))?;
            Ok(json!({ "path": rel }))
        }
        "siGenerate" => {
            let overwrite: Vec<String> = match &arguments["overwrite"] {
                Value::Null => Vec::new(),
                given => serde_json::from_value(given.clone())
                    .map_err(|e| invalid(format!("invalid arguments: overwrite: {e}")))?,
            };
            generate(workspace, &overwrite, arguments["preview"] == json!(true))
        }
        _ => Err(error(
            ws::Code::NotFound,
            format!("unknown operation {operation:?}"),
        )),
    }
}

fn writable(workspace: &ws::Workspace) -> ws::Result<()> {
    if !workspace.is_initialized() || workspace.is_read_only() {
        return Err(error(ws::Code::Conflict, "this workspace is read-only"));
    }
    Ok(())
}

fn write_atomic(workspace: &ws::Workspace, rel: &str, bytes: &[u8]) -> ws::Result<()> {
    let path = workspace.resolve(rel)?;
    let io = |e: std::io::Error| error(ws::Code::Io, format!("{rel}: {e}"));
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(io)?;
    }
    let temp = path.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&temp, bytes).map_err(io)?;
    std::fs::rename(&temp, &path).map_err(io)
}

struct Built {
    facts: facts::Facts,
    existing: Option<String>,
    merged: merge::Merged,
}

fn build(workspace: &ws::Workspace, plan: &Plan, overwrite: &[String]) -> ws::Result<Built> {
    let facts = facts::collect(workspace, plan)?;
    let existing = read(workspace, &paths(workspace).document)?;
    let merged = merge::merge(existing.as_deref(), plan, &facts.sections, overwrite)
        .map_err(|why| error(ws::Code::Conflict, why))?;
    Ok(Built {
        facts,
        existing,
        merged,
    })
}

impl Built {
    fn report(&self, workspace: &ws::Workspace, plan: &Plan) -> Value {
        let sections: Vec<Value> = self
            .merged
            .sections
            .iter()
            .map(|s| {
                json!({ "id": s.id, "kind": s.kind, "state": s.state, "userText": s.user_text })
            })
            .collect();
        let mut gaps = self.facts.gaps.clone();
        for gap in &mut gaps {
            gap.user_text = self
                .merged
                .sections
                .iter()
                .any(|s| s.id == gap.section && s.user_text);
        }
        let text = self.existing.as_deref().unwrap_or(&self.merged.text);
        let references = facts::references(workspace, text);
        json!({
            "path": paths(workspace).document, "exists": self.existing.is_some(),
            "plan": plan, "sections": sections, "gaps": gaps,
            "references": references, "outdatedSources": self.facts.outdated,
        })
    }
}

fn generate(workspace: &ws::Workspace, overwrite: &[String], preview: bool) -> ws::Result<Value> {
    let plan = load_plan(workspace)?;
    let built = build(workspace, &plan, overwrite)?;
    let at = paths(workspace);
    let refs = merge::references_file(&built.merged.text);
    if preview {
        let mut report = built.report(workspace, &plan);
        report["text"] = built.merged.text.clone().into();
        return Ok(report);
    }
    writable(workspace)?;
    let mut manifests = Vec::new();
    for (id, path, dependencies) in [
        (ARTIFACT, &at.document, built.facts.sources.clone()),
        (REFS_ARTIFACT, &at.refs, vec![ARTIFACT.to_string()]),
    ] {
        let mut manifest = match workspace.manifest(id)? {
            Some(found) if found.value.path != *path => {
                return Err(error(
                    ws::Code::Conflict,
                    format!("the artifact id {id} is in use for another file"),
                ))
            }
            Some(found) => found.value,
            None => ws::Manifest::new(id, "supplementaryMaterial", path),
        };
        manifest.format = Some("tex".into());
        manifest.dependencies = dependencies;
        manifest.generation = Some(ws::Generation {
            generator: Some(ws::Generator {
                name: "litcius-si".into(),
                version: Some(env!("CARGO_PKG_VERSION").into()),
                extra: Default::default(),
            }),
            ..Default::default()
        });
        manifests.push(manifest);
    }
    let mut publication = workspace.begin(manifests)?;
    publication.allow_overwrite();
    publication.stage(ARTIFACT, built.merged.text.as_bytes())?;
    publication.stage(REFS_ARTIFACT, refs.as_bytes())?;
    // Nothing the user saved meanwhile is replaced.
    if read(workspace, &at.document)? != built.existing {
        publication.fail("the document changed while it was generated")?;
        return Err(error(
            ws::Code::Conflict,
            "the Supporting Information changed while it was generated; try again",
        ));
    }
    publication.commit()?;
    let built = build(workspace, &plan, &[])?;
    Ok(built.report(workspace, &plan))
}
