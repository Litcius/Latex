//! The reproducibility check: a snapshot is restored to a temporary folder, the
//! recorded analyses are run there again and the outputs compared. The
//! workspace is not changed beyond one line of its activity log.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::atomic::Ordering;

use litcius_workspace as ws;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::jobs::recorded;
use crate::{Analysis, Code, Error, Result, Run};

#[derive(Deserialize)]
pub(crate) struct Reproduce {
    name: String,
    #[serde(default)]
    tolerance: Option<Tolerance>,
}

#[derive(Clone, Copy, Deserialize)]
struct Tolerance {
    relative: f64,
    absolute: f64,
}

const DEFAULT: Tolerance = Tolerance {
    relative: 1e-9,
    absolute: 1e-12,
};

/// Text split into numbers and what lies between them.
fn tokens(text: &str) -> Vec<(&str, Option<f64>)> {
    let bytes = text.as_bytes();
    let (mut out, mut start, mut i) = (Vec::new(), 0, 0);
    while i < bytes.len() {
        let signed =
            matches!(bytes[i], b'-' | b'+') && bytes.get(i + 1).is_some_and(u8::is_ascii_digit);
        if !bytes[i].is_ascii_digit() && !signed {
            i += 1;
            continue;
        }
        let mut end = i + 1;
        while bytes
            .get(end)
            .is_some_and(|c| c.is_ascii_digit() || *c == b'.')
        {
            end += 1;
        }
        if matches!(bytes.get(end), Some(b'e' | b'E')) {
            let digits = end + 1 + usize::from(matches!(bytes.get(end + 1), Some(b'-' | b'+')));
            if bytes.get(digits).is_some_and(u8::is_ascii_digit) {
                end = digits;
                while bytes.get(end).is_some_and(u8::is_ascii_digit) {
                    end += 1;
                }
            }
        }
        out.push((&text[start..i], None));
        out.push((&text[i..end], text[i..end].parse().ok()));
        start = end;
        i = end;
    }
    out.push((&text[start..], None));
    out
}

fn close(before: &str, after: &str, t: Tolerance) -> bool {
    let (a, b) = (tokens(before), tokens(after));
    a.len() == b.len()
        && a.iter().zip(&b).all(|((x, p), (y, q))| match (p, q) {
            (Some(p), Some(q)) => {
                (p - q).abs() <= t.absolute.max(t.relative * p.abs().max(q.abs()))
            }
            _ => x == y,
        })
}

/// `identical`, `withinTolerance`, `different` or `notComparable`.
fn compare(path: &str, hash: &str, before: &Path, after: &Path, t: Tolerance) -> &'static str {
    let Ok(new) = std::fs::read(after) else {
        return "different";
    };
    if ws::hash_bytes(&new) == hash {
        return "identical";
    }
    let text = [".json", ".csv", ".tex", ".txt"]
        .iter()
        .any(|e| path.ends_with(e));
    let old = std::fs::read(before)
        .ok()
        .filter(|b| ws::hash_bytes(b) == hash);
    match (
        text,
        old.and_then(|b| String::from_utf8(b).ok()),
        String::from_utf8(new),
    ) {
        (true, Some(old), Ok(new)) if close(&old, &new, t) => "withinTolerance",
        (true, Some(_), Ok(_)) => "different",
        // Image files may differ without their content differing.
        _ => "notComparable",
    }
}

fn libraries(m: &ws::Manifest) -> Option<Value> {
    m.generation
        .as_ref()?
        .configuration
        .as_ref()?
        .get("libraries")
        .cloned()
}

impl Analysis {
    pub(crate) fn reproduce(
        &self,
        workspace: &ws::Workspace,
        a: Reproduce,
        run: &Run,
    ) -> Result<Value> {
        let t = a.tolerance.unwrap_or(DEFAULT);
        if !(t.relative >= 0.0 && t.absolute >= 0.0) {
            return Err(crate::invalid("tolerances are not negative"));
        }
        let checked =
            litcius_publish::run(workspace, "snapshotVerify", &json!({ "name": a.name }))?;
        let tolerance = json!({ "relative": t.relative, "absolute": t.absolute });
        if checked["intact"] != true {
            return self.concluded(
                workspace,
                &a.name,
                json!({
                    "classification": "failed", "integrity": checked, "artifacts": [],
                    "tolerance": tolerance, "reason": "the snapshot does not verify",
                }),
            );
        }
        let temp = tempfile::tempdir()?;
        let copy = temp.path().join("workspace");
        let restored = litcius_publish::run(
            workspace,
            "snapshotRestore",
            &json!({ "name": a.name, "destination": copy }),
        )?;
        let work = ws::Workspace::open(&copy)?;
        let catalog = work.load()?;
        let kept = workspace
            .resolve(&workspace.config().directories.snapshots)?
            .join(&a.name)
            .join(litcius_publish::FILES);
        let jobs: BTreeMap<String, _> = catalog
            .artifacts
            .iter()
            .filter_map(|(id, m)| Some((id.clone(), recorded(&m.value)?)))
            .collect();
        let ids: BTreeSet<String> = jobs.keys().cloned().collect();
        let order = work
            .status()?
            .graph
            .order(&ids)
            .map_err(|e| crate::invalid(e.to_string()))?;
        let mut results: BTreeMap<String, Value> = BTreeMap::new();
        for id in order {
            if results.contains_key(&id) {
                continue;
            }
            if run.cancel.load(Ordering::SeqCst) {
                return Err(Error::new(Code::Cancelled, "cancelled"));
            }
            let job = &jobs[&id];
            let before = work.load()?;
            match self.execute(&work, job, None, true, run) {
                Ok(_) => {
                    let after = work.load()?;
                    for output in job.outputs() {
                        let (Some(old), Some(new)) =
                            (before.artifacts.get(&output), after.artifacts.get(&output))
                        else {
                            continue;
                        };
                        let path = &old.value.path;
                        let outcome = compare(
                            path,
                            old.value.content_hash.as_deref().unwrap_or_default(),
                            &kept.join(path),
                            &work.resolve(&new.value.path)?,
                            t,
                        );
                        let environment = (libraries(&old.value) != libraries(&new.value))
                            .then(|| json!({ "then": libraries(&old.value), "now": libraries(&new.value) }));
                        results.insert(
                            output.clone(),
                            json!({
                                "artifactId": output, "path": path, "outcome": outcome,
                                "environment": environment,
                            }),
                        );
                    }
                }
                Err(e) if e.code == Code::Cancelled => return Err(e),
                Err(e) => {
                    // A missing interpreter says nothing about the research.
                    let outcome = if e.code == Code::ToolMissing {
                        "notRun"
                    } else {
                        "failed"
                    };
                    for output in job.outputs() {
                        results.insert(
                            output.clone(),
                            json!({
                                "artifactId": output, "outcome": outcome, "reason": e.message,
                                "detail": e.detail,
                            }),
                        );
                    }
                }
            }
        }
        // Generated results with no job that can be run again.
        for (id, m) in &catalog.artifacts {
            let produced = m.value.generation.as_ref().is_some_and(|g| g.is_produced());
            if produced && !results.contains_key(id) {
                results.insert(
                    id.clone(),
                    json!({
                        "artifactId": id, "path": m.value.path, "outcome": "notRun",
                        "reason": "no analysis that Litcius Data Analysis can run is recorded",
                    }),
                );
            }
        }
        let count = |outcome: &str| results.values().filter(|r| r["outcome"] == outcome).count();
        let ran = results.len() - count("notRun") - count("failed");
        let missing = restored["missing"]
            .as_array()
            .is_some_and(|m| !m.is_empty());
        let classification = if count("different") > 0 || (ran == 0 && count("failed") > 0) {
            "failed"
        } else if ran == 0 {
            "notAttempted"
        } else if count("failed") + count("notRun") > 0 || missing {
            "partial"
        } else if count("notComparable") > 0 {
            "executed"
        } else if count("withinTolerance") > 0 {
            "numerical"
        } else {
            "bitwise"
        };
        let report = json!({
            "classification": classification, "integrity": checked,
            "artifacts": results.into_values().collect::<Vec<_>>(),
            "missing": restored["missing"], "tolerance": tolerance,
            "notDone": [
                "compiling the manuscript",
                "recreating the recorded software environment (the current one is used)",
                "running custom scripts or notebooks",
            ],
        });
        self.concluded(workspace, &a.name, report)
    }

    fn concluded(&self, workspace: &ws::Workspace, name: &str, mut report: Value) -> Result<Value> {
        report["snapshot"] = name.into();
        if !workspace.is_read_only() {
            let mut event = ws::AuditEvent::new("reproducibilityChecked");
            event.extra.insert("snapshot".into(), name.into());
            event
                .extra
                .insert("classification".into(), report["classification"].clone());
            workspace.append_event(&event)?;
        }
        Ok(report)
    }
}
