//! The pre-submission check. It reports what can be seen in the files and
//! records; it compiles nothing and says nothing about scientific correctness.

use std::collections::{BTreeMap, BTreeSet};

use litcius_impact::latex::{commands, uncommented};
use litcius_workspace as ws;
use serde_json::{json, Value};

use crate::{snapshot, state};

const MAX_TEXT: u64 = 4 << 20;

struct Issues(Vec<Value>);

impl Issues {
    fn add(&mut self, severity: &str, code: &str, message: String) -> &mut Value {
        self.0
            .push(json!({ "severity": severity, "code": code, "message": message }));
        self.0.last_mut().expect("just pushed")
    }

    fn artifact(&mut self, severity: &str, code: &str, id: &str, message: String) {
        self.add(severity, code, message)["artifactId"] = id.into();
    }

    fn at(&mut self, severity: &str, code: &str, file: &str, line: usize, message: String) {
        let issue = self.add(severity, code, message);
        issue["file"] = file.into();
        issue["line"] = line.into();
    }
}

/// Whether `argument`, written in `from`, names a file of the workspace.
fn exists(workspace: &ws::Workspace, from: &str, argument: &str) -> bool {
    let argument = argument.trim().trim_matches('"');
    let argument = argument.strip_prefix("./").unwrap_or(argument);
    let mut folders = vec![String::new()];
    let mut folder = from;
    while let Some((parent, _)) = folder.rsplit_once('/') {
        folders.push(format!("{parent}/"));
        folder = parent;
    }
    folders.iter().any(|f| {
        ["", ".tex", ".pdf", ".png", ".jpg", ".jpeg"]
            .iter()
            .any(|e| {
                workspace
                    .resolve(&format!("{f}{argument}{e}"))
                    .is_ok_and(|p| p.is_file())
            })
    })
}

/// Keys of the entries of a `.bib` file.
fn bib_keys(text: &str, out: &mut BTreeSet<String>) {
    for entry in text.split('@').skip(1) {
        let Some((kind, rest)) = entry.split_once('{') else {
            continue;
        };
        if ["comment", "string", "preamble"].contains(&kind.trim().to_ascii_lowercase().as_str()) {
            continue;
        }
        if let Some((key, _)) = rest.split_once(',') {
            out.insert(key.trim().to_string());
        }
    }
}

/// Labels, references, citations and inputs of the LaTeX sources.
fn latex(workspace: &ws::Workspace, files: &BTreeMap<String, String>, issues: &mut Issues) {
    let supplementary = format!("{}/", workspace.config().directories.supplementary);
    let mut texts = Vec::new();
    let mut keys = BTreeSet::new();
    let mut has_bib = false;
    for path in files.keys() {
        let tex = path.ends_with(".tex");
        if !tex && !path.ends_with(".bib") {
            continue;
        }
        let Some(text) = state::source(workspace, path)
            .ok()
            .and_then(|p| snapshot::bytes(&p, MAX_TEXT))
            .and_then(|b| String::from_utf8(b).ok())
        else {
            issues.add("warning", "unread", format!("{path} could not be read"));
            continue;
        };
        if tex {
            texts.push((path, uncommented(&text)));
        } else {
            has_bib = true;
            bib_keys(&text, &mut keys);
        }
    }
    // The manuscript and the supplement are separate documents.
    let part = |path: &str| path.starts_with(&supplementary);
    let mut labels: BTreeMap<(bool, String), (&String, usize)> = BTreeMap::new();
    let (mut references, mut citations) = (Vec::new(), Vec::new());
    for (path, masked) in &texts {
        for c in commands(masked) {
            let Some(argument) = c.argument.filter(|a| !a.contains(['\\', '#'])) else {
                continue;
            };
            let line = masked[..c.from].matches('\n').count() + 1;
            if c.name == "bibitem" {
                keys.insert(argument.trim().to_string());
                has_bib = true;
            } else if c.name == "label" {
                let key = (part(path), argument.to_string());
                if labels.insert(key, (path, line)).is_some() {
                    let message = format!("the label {argument} is defined twice");
                    issues.at("error", "duplicateLabel", path, line, message);
                }
            } else if matches!(
                c.name,
                "ref" | "eqref" | "autoref" | "cref" | "Cref" | "pageref"
            ) {
                for label in argument.split(',') {
                    references.push((*path, line, label.trim().to_string()));
                }
            } else if c.name.starts_with("cite") || c.name.ends_with("cite") {
                for key in argument.split(',') {
                    citations.push((*path, line, key.trim().to_string()));
                }
            } else if matches!(c.name, "input" | "include" | "includegraphics")
                && !exists(workspace, path, argument)
            {
                let message = format!("{argument} is not a file of this workspace");
                issues.at("error", "missingFile", path, line, message);
            }
        }
    }
    for (path, line, label) in references {
        if !labels.contains_key(&(part(path), label.clone())) {
            let message = format!("there is no label {label}");
            issues.at("error", "brokenReference", path, line, message);
        }
    }
    for (path, line, key) in citations {
        if key != "*" && !keys.contains(&key) {
            let severity = if has_bib { "error" } else { "warning" };
            let message = format!("no bibliography entry {key} was found");
            issues.at(severity, "unresolvedCitation", path, line, message);
        }
    }
    // What the last compilation left behind, if it was here.
    for (path, _) in &texts {
        let log = format!("{}.log", path.trim_end_matches(".tex"));
        let Some(log_text) = workspace
            .resolve(&log)
            .ok()
            .and_then(|p| snapshot::bytes(&p, 16 << 20))
        else {
            continue;
        };
        let log_text = String::from_utf8_lossy(&log_text);
        if let Some(line) = log_text.lines().find(|l| l.starts_with('!')) {
            let message = format!("the last log of {path} has an error: {line}");
            issues.add("error", "compilation", message);
        }
    }
}

pub(crate) fn validate(workspace: &ws::Workspace) -> ws::Result<Value> {
    let catalog = workspace.load()?;
    let status = workspace.status()?;
    let mut issues = Issues(Vec::new());
    for problem in catalog.problems.iter().chain(&status.problems) {
        let message = format!("{}: {}", problem.path, problem.message);
        issues.add("error", "workspaceRecord", message);
    }
    if workspace.publication_pending()? {
        let message = "a publication was interrupted; recover it first".to_string();
        issues.add("error", "interrupted", message);
    }
    for (id, s) in &status.artifacts {
        let why = s.reasons.join("; ");
        let (severity, code) = match s.state {
            ws::State::Missing => ("error", "missing"),
            ws::State::Stale => ("error", "stale"),
            ws::State::Failed => ("error", "failed"),
            ws::State::Processing => ("error", "processing"),
            ws::State::Conflict => ("warning", "changedByHand"),
            _ if s.incomplete => ("error", "inconsistentGeneration"),
            ws::State::Unknown => ("info", "unverified"),
            ws::State::Current | ws::State::Frozen => continue,
        };
        issues.artifact(severity, code, id, format!("{id}: {why}"));
    }
    for (id, m) in &catalog.artifacts {
        let m = &m.value;
        let produced = m.generation.as_ref().is_some_and(|g| g.is_produced());
        let result = ["numericalResult", "statisticalModel"].contains(&m.artifact_type.as_str());
        if !produced && (result || ["figure", "table"].contains(&m.artifact_type.as_str())) {
            let message = format!("there is no record of how {id} was produced");
            issues.artifact("warning", "noProvenance", id, message);
        }
        let configuration = m.generation.as_ref().and_then(|g| g.configuration.as_ref());
        // A recorded job holds the parameters of every file it made, such as a
        // figure's plotted data. Macro files repeat a values file.
        let accounted = |c: &ws::Extra| c.contains_key("method") || c.contains_key("job");
        if produced && result && !m.path.ends_with(".tex") && !configuration.is_some_and(accounted)
        {
            let message = format!("the method and parameters of {id} are not recorded");
            issues.artifact("warning", "noParameters", id, message);
        }
        if m.path.starts_with(&workspace.config().directories.metadata) {
            let columns = state::source(workspace, &m.path)
                .ok()
                .and_then(|p| snapshot::bytes(&p, MAX_TEXT))
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
                .and_then(|d| d["columns"].as_object().cloned());
            for (column, info) in columns.into_iter().flatten() {
                if info["unit"].is_null() {
                    let message = format!("column {column} in {id} has no unit");
                    issues.artifact("warning", "noUnit", id, message);
                }
            }
        }
    }
    let claims = litcius_impact::run(workspace, "claims", &json!({}))?;
    for claim in claims["claims"].as_array().into_iter().flatten() {
        let severity = match claim["state"].as_str() {
            Some("evidenceMissing" | "evidenceConflict") => "error",
            Some("reviewRequired") => "warning",
            _ => continue,
        };
        let id = claim["claimId"].as_str().unwrap_or_default();
        let message = format!("claim {id} needs review: {}", claim["reasons"]);
        issues.add(severity, "claim", message)["claimId"] = id.into();
    }
    latex(workspace, &state::paths(workspace, &catalog)?, &mut issues);
    let supporting = litcius_si::run(workspace, "si", &json!({}))?;
    if supporting["exists"] == true {
        for gap in supporting["gaps"].as_array().into_iter().flatten() {
            if gap["userText"] != true {
                let message = gap["message"].as_str().unwrap_or_default().to_string();
                issues.add("warning", "supplementGap", message);
            }
        }
    } else {
        let message = "there is no Supporting Information".to_string();
        issues.add("info", "noSupplement", message);
    }
    for entry in snapshot::list(workspace)?["snapshots"]
        .as_array()
        .into_iter()
        .flatten()
    {
        let name = entry["name"].as_str().unwrap_or_default();
        let intact = snapshot::verify(workspace, name).is_ok_and(|v| v["intact"] == true);
        if !intact {
            let message = format!("the snapshot {name} does not verify");
            issues.add("error", "snapshot", message);
        }
    }
    let reproduced = workspace
        .events()?
        .0
        .into_iter()
        .rev()
        .find(|e| e.kind == "reproducibilityChecked")
        .map(|e| {
            json!({ "at": e.at, "snapshot": e.extra.get("snapshot"),
                         "classification": e.extra.get("classification") })
        });
    let rank = |v: &Value| match v["severity"].as_str() {
        Some("error") => 0,
        Some("warning") => 1,
        _ => 2,
    };
    issues.0.sort_by_key(rank);
    Ok(json!({
        "ready": !issues.0.iter().any(|i| i["severity"] == "error"),
        "issues": issues.0, "lastReproducibilityCheck": reproduced,
        "notChecked": ["compilation", "unit consistency beyond missing units", "scientific correctness"],
    }))
}
