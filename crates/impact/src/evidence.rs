//! The current state of artifacts that claims and reports point at.

use std::collections::BTreeMap;

use litcius_workspace::{self as ws, Document};
use serde_json::Value;

const MAX_JSON: u64 = 4 << 20;

pub(crate) fn read(workspace: &ws::Workspace, path: &str) -> Option<Vec<u8>> {
    let file = workspace.resolve(path).ok()?;
    let meta = std::fs::metadata(&file).ok()?;
    (meta.is_file() && meta.len() <= MAX_JSON)
        .then(|| std::fs::read(file).ok())
        .flatten()
}

/// The value set an artifact is, or is generated from.
pub(crate) fn value_set<'a>(
    catalog: &'a ws::Catalog,
    report: &ws::Report,
    id: &str,
) -> Option<&'a ws::Manifest> {
    let is_set = |m: &&ws::Manifest| m.path.ends_with(".values.json");
    let own = catalog.artifacts.get(id).map(|m| &m.value);
    own.filter(is_set).or_else(|| {
        report
            .graph
            .dependencies(id)
            .filter_map(|d| catalog.artifacts.get(d))
            .map(|m| &m.value)
            .find(is_set)
    })
}

/// The evidence as it is now, or `None` if the artifact, its file or the named
/// value is gone.
pub(crate) fn current(
    workspace: &ws::Workspace,
    catalog: &ws::Catalog,
    report: &ws::Report,
    evidence: &ws::Evidence,
) -> Option<ws::Seen> {
    let manifest = &catalog.artifacts.get(&evidence.artifact_id)?.value;
    let content_hash = workspace.hash_file(&manifest.path).ok()??;
    let mut seen = ws::Seen {
        artifact_id: evidence.artifact_id.clone(),
        value_name: evidence.value_name.clone(),
        content_hash: Some(content_hash),
        value: None,
        uncertainty: None,
        unit: None,
        extra: Default::default(),
    };
    if let Some(name) = &evidence.value_name {
        let set = value_set(catalog, report, &evidence.artifact_id)?;
        let set = ws::ValueSet::from_json(&read(workspace, &set.path)?).ok()?;
        let found = set.values.into_iter().find(|v| v.name == *name)?;
        seen.value = Some(found.value);
        seen.uncertainty = found.uncertainty;
        seen.unit = found.unit;
    }
    Some(seen)
}

/// One named number of a result file.
pub(crate) struct Number {
    /// `value`, `coefficient` or `statistic`.
    pub kind: &'static str,
    pub text: String,
    pub uncertainty: Option<String>,
    pub unit: Option<String>,
}

const STATISTICS: [&str; 9] = [
    "n",
    "degreesOfFreedom",
    "statistic",
    "pValue",
    "estimate",
    "rSquared",
    "adjustedRSquared",
    "residualStandardDeviation",
    "reducedChiSquared",
];

/// The numbers in a value set, fitted model or test result; `None` for other
/// files.
pub(crate) fn numbers(path: &str, bytes: &[u8]) -> Option<BTreeMap<String, Number>> {
    let mut out = BTreeMap::new();
    if path.ends_with(".values.json") {
        for v in ws::ValueSet::from_json(bytes).ok()?.values {
            let number = Number {
                kind: "value",
                text: v.value,
                uncertainty: v.uncertainty,
                unit: v.unit,
            };
            out.insert(v.name, number);
        }
        return Some(out);
    }
    if !path.ends_with(".json") {
        return None;
    }
    let document: Value = serde_json::from_slice(bytes).ok()?;
    let text = |v: &Value| v.as_number().map(ToString::to_string);
    for c in document["coefficients"].as_array().into_iter().flatten() {
        let term = c["term"].as_str().or(c["name"].as_str());
        if let (Some(term), Some(estimate)) = (term, text(&c["estimate"])) {
            let number = Number {
                kind: "coefficient",
                text: estimate,
                uncertainty: text(&c["standardError"]),
                unit: c["unit"].as_str().map(Into::into),
            };
            out.insert(term.into(), number);
        }
    }
    for key in STATISTICS {
        if let Some(value) = text(&document[key]) {
            let number = Number {
                kind: "statistic",
                text: value,
                uncertainty: None,
                unit: None,
            };
            out.insert(key.into(), number);
        }
    }
    (!out.is_empty()).then_some(out)
}
