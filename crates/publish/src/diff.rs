//! What changed between a snapshot and another, or the workspace now. A
//! difference is reported, not judged.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use litcius_workspace as ws;
use serde_json::{json, Map, Value};

use crate::snapshot::{self, FILES};
use crate::state::{self, Artifact, State};

const MAX_CONTENT: u64 = 64 << 20;
const MAX_EXAMPLES: usize = 20;
const MAX_LINES: usize = 200;

struct Side<'a> {
    state: State,
    /// `None`: the workspace now.
    files: Option<PathBuf>,
    workspace: &'a ws::Workspace,
}

impl Side<'_> {
    /// The content, only if it still is what was recorded.
    fn bytes(&self, path: &str) -> Option<Vec<u8>> {
        let file = self.state.files.get(path).filter(|f| f.stored)?;
        let full = match &self.files {
            Some(dir) => dir.join(path),
            None => state::source(self.workspace, path).ok()?,
        };
        snapshot::bytes(&full, MAX_CONTENT).filter(|b| ws::hash_bytes(b) == file.sha256)
    }

    fn text(&self, path: &str) -> Option<String> {
        String::from_utf8(self.bytes(path)?).ok()
    }

    fn json(&self, path: &str) -> Option<Value> {
        serde_json::from_slice(&self.bytes(path)?).ok()
    }
}

fn csv(text: &str) -> Vec<Vec<String>> {
    let (mut rows, mut row, mut cell) = (Vec::new(), Vec::new(), String::new());
    let (mut quoted, mut chars) = (false, text.chars().peekable());
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                cell.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            ',' if !quoted => row.push(std::mem::take(&mut cell)),
            '\n' if !quoted => {
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            '\r' if !quoted => {}
            c => cell.push(c),
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

/// Columns by name, rows by position.
fn table(before: &str, after: &str) -> Value {
    let (a, b) = (csv(before), csv(after));
    let header = |t: &[Vec<String>]| t.first().cloned().unwrap_or_default();
    let (ha, hb) = (header(&a), header(&b));
    let (rows_a, rows_b) = (a.len().saturating_sub(1), b.len().saturating_sub(1));
    let mut changed = Map::new();
    let mut examples = Vec::new();
    for (i, column) in ha.iter().enumerate() {
        let Some(j) = hb.iter().position(|c| c == column) else {
            continue;
        };
        let mut count = 0;
        for (row, (x, y)) in a.iter().zip(&b).enumerate().skip(1) {
            let (x, y) = (x.get(i), y.get(j));
            if x != y {
                count += 1;
                if examples.len() < MAX_EXAMPLES {
                    examples.push(json!({ "row": row, "column": column, "before": x, "after": y }));
                }
            }
        }
        if count > 0 {
            changed.insert(column.clone(), count.into());
        }
    }
    let missing = |from: &[String], in_: &[String]| -> Vec<String> {
        from.iter().filter(|c| !in_.contains(c)).cloned().collect()
    };
    json!({
        "rowsBefore": rows_a, "rowsAfter": rows_b,
        "addedColumns": missing(&hb, &ha), "removedColumns": missing(&ha, &hb),
        "changedCells": changed, "examples": examples,
    })
}

/// Removed and added lines, or `None` if there are too many to compare.
fn lines(before: &str, after: &str) -> Option<Vec<Value>> {
    let (a, b): (Vec<&str>, Vec<&str>) = (before.lines().collect(), after.lines().collect());
    let start = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let end = a[start..]
        .iter()
        .rev()
        .zip(b[start..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    let (a, b) = (&a[start..a.len() - end], &b[start..b.len() - end]);
    if a.len().saturating_mul(b.len()) > 4_000_000 {
        return None;
    }
    // Longest common subsequence, from the end.
    let width = b.len() + 1;
    let mut common = vec![0u32; (a.len() + 1) * width];
    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            common[i * width + j] = if a[i] == b[j] {
                common[(i + 1) * width + j + 1] + 1
            } else {
                common[(i + 1) * width + j].max(common[i * width + j + 1])
            };
        }
    }
    let (mut i, mut j, mut out) = (0, 0, Vec::new());
    while (i < a.len() || j < b.len()) && out.len() < MAX_LINES {
        if i < a.len() && j < b.len() && a[i] == b[j] {
            i += 1;
            j += 1;
        } else if i < a.len()
            && (j == b.len() || common[(i + 1) * width + j] >= common[i * width + j + 1])
        {
            out.push(json!({ "sign": "-", "line": start + i + 1, "text": a[i] }));
            i += 1;
        } else {
            out.push(json!({ "sign": "+", "line": start + j + 1, "text": b[j] }));
            j += 1;
        }
    }
    Some(out)
}

fn change(before: bool, after: bool) -> &'static str {
    match (before, after) {
        (false, _) => "added",
        (_, false) => "removed",
        _ => "changed",
    }
}

/// The recorded method and parameters, without what a run merely reports.
fn method(a: Option<&Artifact>) -> Value {
    let configuration = a.and_then(|a| a.configuration.as_ref());
    let pick = |key: &str| configuration.and_then(|c| c.get(key)).cloned();
    json!({ "method": pick("method"), "parameters": pick("parameters") })
}

/// Why the artifact at `path` may differ: its sources of data, or the way they
/// were processed, anywhere upstream.
fn cause(from: &Side, to: &Side, changed: &BTreeSet<&String>, path: &str) -> &'static str {
    let find = |id: &str| {
        to.state
            .artifacts
            .get(id)
            .or_else(|| from.state.artifacts.get(id))
    };
    let mut queue: Vec<String> = [&to.state, &from.state]
        .iter()
        .flat_map(|s| s.artifacts.values())
        .filter(|a| a.path == path)
        .map(|a| a.artifact_id.clone())
        .collect();
    let mut seen = BTreeSet::new();
    let (mut data, mut how) = (false, false);
    while let Some(id) = queue.pop() {
        if !seen.insert(id.clone()) {
            continue;
        }
        let Some(a) = find(&id) else { continue };
        if method(from.state.artifacts.get(&id)) != method(to.state.artifacts.get(&id)) {
            how |= from.state.artifacts.contains_key(&id);
        }
        if a.path != path && changed.contains(&a.path) {
            if a.artifact_type == "analysisConfiguration" {
                how = true;
            } else if a.generator.is_none() {
                data = true;
            }
        }
        queue.extend(a.dependencies.iter().cloned());
    }
    match (data, how, from.state.software == to.state.software) {
        (true, true, _) => "dataAndMethod",
        (true, false, _) => "data",
        (false, true, _) => "method",
        (false, false, false) => "environment",
        _ => "unexplained",
    }
}

fn values(document: Option<Value>) -> BTreeMap<String, Value> {
    document
        .and_then(|d| d["values"].as_array().cloned())
        .into_iter()
        .flatten()
        .filter_map(|v| Some((v["name"].as_str()?.to_string(), v)))
        .collect()
}

fn steps(document: Option<Value>) -> BTreeMap<String, Value> {
    document
        .and_then(|d| d["steps"].as_array().cloned())
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(i, s)| {
            let id = s["id"]
                .as_str()
                .map_or_else(|| format!("#{}", i + 1), Into::into);
            (id, s)
        })
        .collect()
}

fn side<'a>(workspace: &'a ws::Workspace, name: Option<&str>) -> ws::Result<Side<'a>> {
    Ok(match name {
        Some(name) => Side {
            state: snapshot::load(workspace, name)?.state(),
            files: Some(snapshot::directory(workspace, name)?.join(FILES)),
            workspace,
        },
        None => Side {
            state: state::current(workspace)?,
            files: None,
            workspace,
        },
    })
}

pub(crate) fn diff(workspace: &ws::Workspace, from: &str, to: Option<&str>) -> ws::Result<Value> {
    let (a, b) = (side(workspace, Some(from))?, side(workspace, to)?);
    let paths: BTreeSet<&String> = a.state.files.keys().chain(b.state.files.keys()).collect();
    let hash = |s: &Side, p: &str| s.state.files.get(p).map(|f| f.sha256.clone());
    let changed: BTreeSet<&String> = paths
        .into_iter()
        .filter(|p| hash(&a, p) != hash(&b, p))
        .collect();
    let mut out: BTreeMap<&str, Vec<Value>> = [
        "datasets",
        "processing",
        "parameters",
        "results",
        "figures",
        "tables",
        "manuscript",
        "supplementary",
        "other",
    ]
    .into_iter()
    .map(|k| (k, Vec::new()))
    .collect();
    for path in &changed {
        let path = path.as_str();
        let (old, new) = (a.state.files.get(path), b.state.files.get(path));
        let role = new.or(old).map_or("other", |f| f.role.as_str());
        // The workspace's own records are compared through what they record.
        if role == "record" {
            continue;
        }
        let mut entry = json!({ "path": path, "change": change(old.is_some(), new.is_some()) });
        let both = old.is_some() && new.is_some();
        if path.ends_with(".values.json") {
            let (x, y) = (values(a.json(path)), values(b.json(path)));
            let names: BTreeSet<&String> = x.keys().chain(y.keys()).collect();
            for name in names {
                let (before, after) = (x.get(name), y.get(name));
                if before == after {
                    continue;
                }
                let number = |v: Option<&Value>| v?["value"].as_str()?.parse::<f64>().ok();
                let same_unit = before.map(|v| &v["unit"]) == after.map(|v| &v["unit"]);
                let difference = number(before)
                    .zip(number(after))
                    .filter(|_| same_unit)
                    .and_then(|(p, q)| format!("{:.11e}", q - p).parse::<f64>().ok());
                out.entry("results").or_default().push(json!({
                    "path": path, "name": name, "before": before, "after": after,
                    "difference": difference, "cause": cause(&a, &b, &changed, path),
                }));
            }
            continue;
        }
        let kind = match role {
            "dataset" => {
                if both && path.ends_with(".csv") {
                    entry["detail"] = a
                        .text(path)
                        .zip(b.text(path))
                        .map_or(Value::Null, |(x, y)| table(&x, &y));
                } else if both && path.ends_with(".json") {
                    entry["lines"] = json!(a
                        .text(path)
                        .zip(b.text(path))
                        .and_then(|(x, y)| lines(&x, &y)));
                }
                entry["cause"] = cause(&a, &b, &changed, path).into();
                "datasets"
            }
            "analysis" => {
                let (x, y) = (steps(a.json(path)), steps(b.json(path)));
                let ids: BTreeSet<&String> = x.keys().chain(y.keys()).collect();
                for id in ids {
                    let (before, after) = (x.get(id), y.get(id));
                    if before != after {
                        out.entry("processing").or_default().push(json!({
                            "path": path, "step": id,
                            "change": change(before.is_some(), after.is_some()),
                            "before": before, "after": after,
                        }));
                    }
                }
                if x.is_empty() && y.is_empty() {
                    entry["lines"] = json!(a
                        .text(path)
                        .zip(b.text(path))
                        .and_then(|(x, y)| lines(&x, &y)));
                    "processing"
                } else {
                    continue;
                }
            }
            "figure" | "table" => {
                entry["cause"] = cause(&a, &b, &changed, path).into();
                if both && path.ends_with(".tex") {
                    entry["lines"] = json!(a
                        .text(path)
                        .zip(b.text(path))
                        .and_then(|(x, y)| lines(&x, &y)));
                }
                if role == "figure" {
                    "figures"
                } else {
                    "tables"
                }
            }
            "manuscript" | "supplementary" => {
                if both && [".tex", ".bib"].iter().any(|e| path.ends_with(e)) {
                    entry["lines"] = json!(a
                        .text(path)
                        .zip(b.text(path))
                        .and_then(|(x, y)| lines(&x, &y)));
                }
                if role == "manuscript" {
                    "manuscript"
                } else {
                    "supplementary"
                }
            }
            _ => "other",
        };
        out.entry(kind).or_default().push(entry);
    }
    let ids: BTreeSet<&String> = a
        .state
        .artifacts
        .keys()
        .chain(b.state.artifacts.keys())
        .collect();
    let (mut added, mut removed) = (Vec::new(), Vec::new());
    for id in ids {
        let (x, y) = (a.state.artifacts.get(id), b.state.artifacts.get(id));
        if x.is_some() && y.is_some() && method(x) != method(y) {
            out.entry("parameters")
                .or_default()
                .push(json!({ "artifactId": id, "before": method(x), "after": method(y) }));
        }
        let edges = |a: Option<&Artifact>| -> BTreeSet<String> {
            a.map(|a| a.dependencies.iter().cloned().collect())
                .unwrap_or_default()
        };
        let (x, y) = (edges(x), edges(y));
        added.extend(y.difference(&x).map(|d| json!([d, id])));
        removed.extend(x.difference(&y).map(|d| json!([d, id])));
    }
    let claim_ids: BTreeSet<&String> = a.state.claims.keys().chain(b.state.claims.keys()).collect();
    let claims: Vec<Value> = claim_ids
        .into_iter()
        .filter_map(|id| {
            let (x, y) = (a.state.claims.get(id), b.state.claims.get(id));
            let evidence: Vec<&str> = y.or(x)?["evidence"]
                .as_array()?
                .iter()
                .filter_map(|e| e["artifactId"].as_str())
                .filter(|e| {
                    let of = |s: &Side| hash(s, &s.state.artifacts.get(*e)?.path);
                    of(&a) != of(&b)
                })
                .collect();
            (x != y || !evidence.is_empty()).then(|| {
                let kind = if x == y {
                    "evidenceChanged"
                } else {
                    change(x.is_some(), y.is_some())
                };
                json!({ "claimId": id, "change": kind, "changedEvidence": evidence,
                        "quote": y.or(x).map(|c| &c["anchor"]["quote"]) })
            })
        })
        .collect();
    let software = |x: &State, y: &State| -> Vec<String> {
        y.software.difference(&x.software).cloned().collect()
    };
    let mut result = json!(out);
    result["from"] = from.into();
    result["to"] = json!(to);
    result["claims"] = claims.into();
    result["environment"] =
        json!({ "added": software(&a.state, &b.state), "removed": software(&b.state, &a.state) });
    result["dependencies"] = json!({ "added": added, "removed": removed });
    Ok(result)
}
