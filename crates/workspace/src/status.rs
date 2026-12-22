//! Artifact states, computed from content hashes on every call.
use crate::error::Result;
use crate::fsio;
use crate::model::{Generation, Manifest};
use crate::paths;
use crate::publish::Failure;
use crate::workspace::{Catalog, Problem, Workspace};
use crate::Graph;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

/// The state of an artifact. `Unknown` means the metadata does not allow a
/// verdict; it is never guessed to be current.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Current,
    Stale,
    Processing,
    Failed,
    Missing,
    Conflict,
    Frozen,
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
pub struct ArtifactStatus {
    pub state: State,
    /// Why, in plain English; may be non-empty for a current artifact.
    pub reasons: Vec<String>,
    /// Hash of the file now, if it exists.
    pub content_hash: Option<String>,
    /// Only part of its generation is here (interrupted publication or partial
    /// sync), so its file must not be consumed with the others.
    pub incomplete: bool,
}

#[derive(Debug)]
pub struct Report {
    pub artifacts: BTreeMap<String, ArtifactStatus>,
    pub graph: Graph,
    pub problems: Vec<Problem>,
}

impl Report {
    /// Stale, failed and missing generated artifacts, dependencies first.
    /// Artifacts in conflict or frozen are never regenerated implicitly.
    pub fn to_regenerate(&self) -> std::result::Result<Vec<String>, crate::Cycle> {
        let ids: BTreeSet<String> = self
            .artifacts
            .iter()
            .filter(|(id, s)| {
                matches!(s.state, State::Stale | State::Failed | State::Missing)
                    && self.graph.dependencies(id).next().is_some()
            })
            .map(|(id, _)| id.clone())
            .collect();
        self.graph.order(&ids)
    }
}

impl Workspace {
    /// Computes the state of every artifact.
    pub fn status(&self) -> Result<Report> {
        let mut catalog = self.load()?;
        let graph = catalog.graph();
        let cyclic = graph.cyclic();
        if let Some(cycle) = graph.find_cycle() {
            catalog.problems.push(Problem {
                path: String::new(),
                artifact: cycle.0.first().cloned(),
                message: cycle.to_string(),
            });
        }

        let mut hashes: BTreeMap<&str, Option<String>> = BTreeMap::new();
        let mut unreadable: BTreeMap<&str, String> = BTreeMap::new();
        let mut listings = paths::Listings::default();
        for (id, m) in &catalog.artifacts {
            let hash = paths::resolve_with(&self.root, &m.value.path, &mut listings)
                .and_then(|p| self.cache.hash(&p));
            match hash {
                Ok(h) => {
                    hashes.insert(id, h);
                }
                Err(e) => {
                    unreadable.insert(id, e.message);
                }
            }
        }

        let mut owners: BTreeMap<String, Vec<&str>> = BTreeMap::new();
        for (id, m) in &catalog.artifacts {
            let key: Vec<String> = m.value.path.split('/').map(paths::fold).collect();
            owners.entry(key.join("/")).or_default().push(id);
        }
        let shared: BTreeSet<&str> = owners
            .values()
            .filter(|ids| ids.len() > 1)
            .flatten()
            .copied()
            .collect();

        let interrupted = self.pending_publications()?;
        let mut problems = Vec::new();
        for p in &interrupted {
            problems.push(Problem {
                path: format!(".litcius/journal/{}", p.id),
                artifact: None,
                message: if p.active {
                    "a publication is in progress".into()
                } else {
                    "a publication was interrupted; run recovery".into()
                },
            });
        }
        let values = self.value_sets(&catalog);
        let twice = crate::values::collisions(values.iter().map(|(_, s)| s));
        for name in &twice {
            problems.push(Problem {
                path: String::new(),
                artifact: None,
                message: format!("macro \\{name} is defined by more than one value set"),
            });
        }

        let (mut order, stuck) = graph.sort();
        order.extend(stuck);
        let mut states: BTreeMap<String, ArtifactStatus> = BTreeMap::new();
        for id in &order {
            let Some(found) = catalog.artifacts.get(id) else {
                continue;
            };
            let m = &found.value;
            let inputs = catalog.inputs_of(id, m);
            let hash = hashes.get(id.as_str()).cloned().flatten();
            let mut reasons = Vec::new();
            let journal = interrupted.iter().find(|p| p.artifacts.contains(id));

            let mut conflict = Vec::new();
            if cyclic.contains(id) {
                conflict.push("part of a dependency cycle".to_string());
            }
            if shared.contains(id.as_str()) {
                conflict.push("another artifact uses the same path".into());
            }
            if catalog
                .problems
                .iter()
                .any(|p| p.artifact.as_ref() == Some(id) && p.path.ends_with(".json"))
            {
                conflict.push("there is a second manifest for this id".into());
            }
            if let Some(e) = unreadable.get(id.as_str()) {
                conflict.push(e.clone());
            }
            if journal.is_some_and(|p| !p.active) {
                conflict.push("interrupted publication".into());
            }
            let before = conflict.len();
            self.check_members(id, m, &catalog, &mut conflict);
            let incomplete = journal.is_some() || conflict.len() > before;
            let edited = hash.is_some() && m.content_hash.is_some() && hash != m.content_hash;
            if edited {
                let produced = m.generation.as_ref().is_some_and(|g| g.is_produced());
                if produced || m.frozen == Some(true) {
                    conflict.push("the file differs from what was generated".into());
                } else {
                    reasons.push("the file changed since its hash was recorded".into());
                }
            }

            let processing = journal.is_some_and(|p| p.active)
                || fsio::is_locked(&self.internal(&format!("runs/{id}.lock"))?);
            let (mut stale, mut unknown) = (Vec::new(), Vec::new());
            let recorded = m.generation.as_ref().map(|g| &g.inputs);
            for dep in &inputs {
                let now = hashes.get(dep.as_str()).cloned().flatten();
                if !catalog.artifacts.contains_key(dep) {
                    stale.push(format!("dependency {dep} has no manifest"));
                    continue;
                }
                match states.get(dep).map(|s| s.state) {
                    Some(State::Current | State::Frozen) | None => {}
                    Some(State::Unknown) => unknown.push(format!("dependency {dep} is unverified")),
                    Some(_) => stale.push(format!("dependency {dep} is not current")),
                }
                match recorded.and_then(|r| r.get(dep)) {
                    None => unknown.push(format!("no record of the {dep} content used")),
                    Some(used) if now.as_ref().is_some_and(|n| n != used) => {
                        stale.push(format!("input {dep} changed"))
                    }
                    Some(_) => {}
                }
            }
            if let Some(recorded) = recorded {
                for gone in recorded.keys().filter(|k| !inputs.contains(k)) {
                    stale.push(format!("{gone} is no longer a dependency"));
                }
            }
            if !inputs.is_empty() && m.content_hash.is_none() {
                unknown.push("no content hash recorded".into());
            }

            let failure = self.failure(id)?.filter(|f: &Failure| {
                f.inputs
                    .iter()
                    .all(|(dep, h)| hashes.get(dep.as_str()).and_then(Option::as_ref) == Some(h))
            });

            let state = if processing {
                State::Processing
            } else if hash.is_none() && !unreadable.contains_key(id.as_str()) {
                reasons.push(format!("{:?} does not exist", m.path));
                if let Some(f) = &failure {
                    reasons.push(format!("last run failed: {}", f.message));
                }
                State::Missing
            } else if !conflict.is_empty() {
                reasons.append(&mut conflict);
                State::Conflict
            } else if m.frozen == Some(true) {
                State::Frozen
            } else if let Some(f) = failure {
                reasons.push(format!("last run failed: {}", f.message));
                State::Failed
            } else if !stale.is_empty() {
                reasons.append(&mut stale);
                State::Stale
            } else if !unknown.is_empty() {
                reasons.append(&mut unknown);
                State::Unknown
            } else {
                State::Current
            };
            states.insert(
                id.clone(),
                ArtifactStatus {
                    state,
                    reasons,
                    content_hash: hash,
                    incomplete,
                },
            );
        }
        catalog.problems.append(&mut problems);
        Ok(Report {
            artifacts: states,
            graph,
            problems: catalog.problems,
        })
    }

    /// Members of one generation must agree, or only part of it has arrived
    /// (for instance through a sync client).
    fn check_members(&self, id: &str, m: &Manifest, catalog: &Catalog, out: &mut Vec<String>) {
        let Some(g) = &m.generation else { return };
        let Some(generation) = &g.generation_id else {
            return;
        };
        for member in g.members.iter().filter(|other| *other != id) {
            let other = catalog
                .artifacts
                .get(member)
                .and_then(|o| o.value.generation.as_ref());
            // A member regenerated later on its own is fine; an older one is not.
            let behind = other.is_none_or(|o| {
                let at = |g: &Generation| g.generated_at.as_deref().and_then(fsio::instant);
                o.generation_id.as_ref() != Some(generation) && at(o) < at(g)
            });
            if behind {
                out.push(format!("{member} is from an older generation"));
            }
        }
    }
}
