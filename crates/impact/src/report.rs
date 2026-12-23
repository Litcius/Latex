//! The impact report: deterministic tracking through the dependency graph and
//! explicit links only. No text is guessed to be affected.

use std::collections::{BTreeMap, BTreeSet};

use litcius_workspace as ws;
use serde_json::{json, Map, Value};

use crate::evidence::{self, Number};
use crate::manuscript::Manuscript;
use crate::{claims, Context};

/// The kept copy of the file the last publication replaced.
fn previous(workspace: &ws::Workspace, id: &str) -> Result<Vec<u8>, &'static str> {
    let (path, hash) = workspace
        .previous_output(id)
        .map_err(|_| "unreadable")?
        .ok_or("notKept")?;
    let bytes = std::fs::read(path).map_err(|_| "notKept")?;
    if ws::hash_bytes(&bytes) != hash {
        return Err("unreadable");
    }
    Ok(bytes)
}

/// Twelve significant digits, so that decimal inputs give decimal differences.
fn tidy(x: f64) -> f64 {
    format!("{x:.11e}").parse().unwrap_or(x)
}

fn difference(name: &str, before: &Number, after: &Number, out: &mut Map<String, Value>) {
    let (Ok(a), Ok(b)) = (before.text.parse::<f64>(), after.text.parse::<f64>()) else {
        return;
    };
    // Numbers in different units are not subtracted.
    if before.unit != after.unit || !a.is_finite() || !b.is_finite() {
        return;
    }
    out.insert("difference".into(), tidy(b - a).into());
    // A ratio says nothing from zero, across a sign change or for p-values.
    if a != 0.0 && a.signum() == b.signum() && name != "pValue" {
        out.insert("relativeDifference".into(), tidy((b - a) / a.abs()).into());
    }
}

fn values(path: &str, before: Option<&[u8]>, after: Option<&[u8]>) -> Vec<Value> {
    let read = |b: Option<&[u8]>| b.and_then(|b| evidence::numbers(path, b));
    let (before, after) = (read(before), read(after));
    let names: BTreeSet<&String> = before
        .iter()
        .chain(&after)
        .flat_map(BTreeMap::keys)
        .collect();
    names
        .into_iter()
        .map(|name| {
            let old = before.as_ref().and_then(|m| m.get(name));
            let new = after.as_ref().and_then(|m| m.get(name));
            let mut out = Map::new();
            out.insert("name".into(), name.as_str().into());
            let either = new.or(old);
            out.insert("kind".into(), either.map_or("value", |n| n.kind).into());
            if let Some(unit) = either.and_then(|n| n.unit.clone()) {
                out.insert("unit".into(), unit.into());
            }
            for (side, number) in [("previous", old), ("current", new)] {
                if let Some(n) = number {
                    out.insert(side.into(), n.text.clone().into());
                    if let Some(u) = &n.uncertainty {
                        out.insert(format!("{side}Uncertainty"), u.clone().into());
                    }
                }
            }
            if let (Some(old), Some(new)) = (old, new) {
                difference(name, old, new, &mut out);
                let same = old.text == new.text
                    && old.uncertainty == new.uncertainty
                    && old.unit == new.unit;
                out.insert("changed".into(), (!same).into());
            } else if before.is_some() && after.is_some() {
                out.insert("changed".into(), true.into());
            }
            out.into()
        })
        .collect()
}

/// `changed`: the artifacts to start from. Without it, those that are not
/// current and those whose last publication changed their file.
pub(crate) fn impact(context: &Context<'_>, changed: Option<Vec<String>>) -> ws::Result<Value> {
    let Context {
        workspace,
        catalog,
        report,
        ..
    } = context;
    let seeds: BTreeSet<String> = match changed {
        Some(ids) => {
            for id in &ids {
                if !report.artifacts.contains_key(id) {
                    return Err(ws::Error {
                        code: ws::Code::NotFound,
                        message: format!("no artifact {id:?}"),
                    });
                }
            }
            ids.into_iter().collect()
        }
        None => report
            .artifacts
            .iter()
            .filter(|(id, status)| {
                let off = !matches!(
                    status.state,
                    ws::State::Current | ws::State::Frozen | ws::State::Unknown
                );
                let replaced = workspace
                    .previous_output(id)
                    .ok()
                    .flatten()
                    .is_some_and(|(_, hash)| status.content_hash.as_ref() != Some(&hash));
                off || replaced
            })
            .map(|(id, _)| id.clone())
            .collect(),
    };
    let mut affected = seeds.clone();
    for seed in &seeds {
        affected.extend(report.graph.downstream(seed));
    }

    let manuscript = Manuscript::read(workspace, catalog, &context.buffers);
    let mut occurrences = manuscript.occurrences(workspace, catalog);
    occurrences.retain(|o| affected.contains(&o.artifact_id));
    let artifacts: Vec<Value> = affected
        .iter()
        .filter_map(|id| {
            let m = &catalog.artifacts.get(id)?.value;
            let status = report.artifacts.get(id)?;
            let before = previous(workspace, id);
            let after = evidence::read(workspace, &m.path);
            let kept = match &before {
                Ok(bytes) => json!({ "available": true, "contentHash": ws::hash_bytes(bytes) }),
                Err(reason) => json!({ "available": false, "reason": reason }),
            };
            let content_changed = before
                .as_ref()
                .ok()
                .map(|b| status.content_hash.as_ref() != Some(&ws::hash_bytes(b)));
            Some(json!({
                "artifactId": id, "type": m.artifact_type, "name": m.name, "path": m.path,
                "state": status.state, "reasons": status.reasons,
                "source": seeds.contains(id),
                "previous": kept,
                "contentHash": status.content_hash,
                "contentChanged": content_changed,
                "values": values(&m.path, before.ok().as_deref(), after.as_deref()),
            }))
        })
        .collect();
    let sections: BTreeSet<&str> = occurrences
        .iter()
        .filter_map(|o| o.section.as_deref())
        .collect();
    let claims: Vec<Value> = claims::list(context, &manuscript)?
        .into_iter()
        .filter(|c| {
            c["evidence"].as_array().is_some_and(|e| {
                e.iter()
                    .any(|e| affected.contains(e["artifactId"].as_str().unwrap_or_default()))
            })
        })
        .collect();
    Ok(json!({
        "sources": seeds, "artifacts": artifacts, "occurrences": occurrences,
        "sections": sections, "claims": claims,
    }))
}
