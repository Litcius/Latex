//! Publishing a set of outputs so that a crash leaves all old or all new.
use crate::error::{Code, Error, Result};
use crate::fsio::{self, Lock};
use crate::model::*;
use crate::values::{self, ValueSet};
use crate::workspace::{Revision, Workspace};
use crate::{json, paths, validate};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Duration;

const PREPARED: &str = "prepared";
const COMMITTED: &str = "committed";

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    path: String,
    new_hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    old_hash: Option<String>,
}

/// `.litcius/journal/<id>.json`
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Journal {
    schema_version: String,
    state: String,
    host: String,
    artifacts: Vec<String>,
    /// Entry `i` has its new bytes in `staging/<id>/new/i` and any replaced
    /// bytes in `staging/<id>/old/i`.
    entries: Vec<Entry>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Failure {
    pub message: String,
    pub at: String,
    pub inputs: BTreeMap<String, String>,
}

/// An unfinished publication found on disk.
pub(crate) struct Pending {
    pub id: String,
    pub artifacts: Vec<String>,
    pub active: bool,
}

/// What [`Workspace::recover`] did with one publication.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Recovery {
    /// The previous generation was restored.
    RolledBack(String),
    /// The new generation was already complete; cleanup was finished.
    Completed(String),
    /// Files changed since the interruption, so nothing was overwritten. The
    /// journal and both generations are left for the user.
    Blocked(String, String),
}

struct Output {
    manifest: Manifest,
    revision: Option<Revision>,
    previous: Option<Manifest>,
    inputs: BTreeMap<String, String>,
    _run: Lock,
}

/// A generation being produced. Nothing visible changes until [`commit`].
///
/// [`commit`]: Publication::commit
pub struct Publication<'w> {
    ws: &'w Workspace,
    id: String,
    staging: PathBuf,
    outputs: Vec<Output>,
    sources: bool,
    overwrite: bool,
    _alive: Lock,
}

fn simulated() -> Error {
    Error::new(Code::Io, "simulated crash")
}

impl Workspace {
    /// Makes the library stop, as if the process died, at the `step`-th durable
    /// step from now. For tests.
    #[doc(hidden)]
    pub fn crash_after(&self, step: usize) {
        self.crash_after.store(step, Ordering::SeqCst);
    }

    /// Makes the next commit record report an error after reaching the disk.
    /// For tests.
    #[doc(hidden)]
    pub fn fail_after_commit_record(&self) {
        self.fail_commit.store(true, Ordering::SeqCst);
    }

    fn step(&self) -> Result<()> {
        let left = self.crash_after.load(Ordering::SeqCst);
        if left == 0 {
            return Err(simulated());
        }
        if left != usize::MAX {
            self.crash_after.store(left - 1, Ordering::SeqCst);
        }
        Ok(())
    }

    fn crashed(&self) -> bool {
        self.crash_after.load(Ordering::SeqCst) == 0
    }

    /// Starts generating the files of `manifests`. Marks them as processing and
    /// remembers the content of every input. Every dependency must exist.
    pub fn begin(&self, manifests: Vec<Manifest>) -> Result<Publication<'_>> {
        self.writable()?;
        if manifests.is_empty() {
            return Err(Error::input("nothing to publish"));
        }
        let catalog = self.load()?;
        let members: BTreeSet<&str> = manifests.iter().map(|m| m.artifact_id.as_str()).collect();
        if members.len() != manifests.len() {
            return Err(Error::input("an artifact is listed twice"));
        }
        let runs = self.internal_dir("runs")?;
        let mut outputs = Vec::new();
        for manifest in &manifests {
            manifest.to_json()?;
            let id = &manifest.artifact_id;
            let run = fsio::lock(&runs.join(format!("{id}.lock")), Duration::from_millis(200))?;
            let mut inputs = BTreeMap::new();
            for dep in catalog.inputs_of(id, manifest) {
                if members.contains(dep.as_str()) {
                    continue;
                }
                let hash = match catalog.artifacts.get(&dep) {
                    Some(d) => self.hash_file(&d.value.path)?,
                    None => None,
                };
                let hash = hash.ok_or_else(|| {
                    Error::new(Code::NotFound, format!("input {dep} of {id} is missing"))
                })?;
                inputs.insert(dep, hash);
            }
            let found = self.manifest(id)?;
            outputs.push(Output {
                manifest: manifest.clone(),
                revision: found.as_ref().map(|f| f.revision.clone()),
                previous: found.map(|f| f.value),
                inputs,
                _run: run,
            });
        }
        let id = fsio::unique_id();
        let (staging, alive) = {
            // Under the lock so that recovery does not collect the new folder.
            let _lock = self.lock()?;
            let staging = self.internal_dir(&format!("staging/{id}"))?;
            std::fs::create_dir_all(staging.join("new"))?;
            let alive = fsio::lock(&staging.join("alive"), Duration::ZERO)?;
            (staging, alive)
        };
        Ok(Publication {
            ws: self,
            id,
            staging,
            outputs,
            overwrite: false,
            sources: false,
            _alive: alive,
        })
    }

    pub(crate) fn failure(&self, id: &str) -> Result<Option<Failure>> {
        let path = self.internal(&format!("runs/{id}.failure.json"))?;
        Ok(fsio::read_limited(&path, json::MAX_MANIFEST)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok()))
    }

    fn journals(&self) -> Result<Vec<(String, PathBuf)>> {
        let dir = self.internal("journal")?;
        let entries = match std::fs::read_dir(&dir) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e.into()),
        };
        let mut out: Vec<_> = entries
            .filter_map(|e| e.ok()?.file_name().into_string().ok())
            .filter_map(|n| {
                let id = n.strip_suffix(".json")?;
                validate::check_id(id)
                    .is_ok()
                    .then(|| (id.to_string(), dir.join(&n)))
            })
            .collect();
        out.sort();
        Ok(out)
    }

    fn read_journal(&self, path: &Path) -> Result<Journal> {
        let value = json::parse(&fsio::read_limited(path, json::MAX_METADATA)?)?;
        if json::version_of(&value)?.0 != json::MAJOR {
            return Err(Error::new(Code::Unsupported, "journal of a newer version"));
        }
        serde_json::from_value(value).map_err(|e| Error::input(format!("bad journal: {e}")))
    }

    pub(crate) fn pending_publications(&self) -> Result<Vec<Pending>> {
        let mut out = Vec::new();
        for (id, path) in self.journals()? {
            let active = fsio::is_locked(&self.internal(&format!("staging/{id}/alive"))?);
            let journal = match self.read_journal(&path) {
                Ok(j) => j,
                Err(e) if e.code == Code::NotFound => continue,
                Err(_) => Journal {
                    schema_version: String::new(),
                    state: String::new(),
                    host: String::new(),
                    artifacts: Vec::new(),
                    entries: Vec::new(),
                },
            };
            out.push(Pending {
                id,
                artifacts: journal.artifacts,
                active,
            });
        }
        Ok(out)
    }

    /// Whether some publication is under way or was interrupted, so that outputs
    /// may be half old and half new. Check before and after reading several.
    pub fn publication_pending(&self) -> Result<bool> {
        Ok(!self.journals()?.is_empty())
    }

    /// Finishes or undoes interrupted publications. `force` also handles
    /// journals written on another computer.
    pub fn recover(&self, force: bool) -> Result<Vec<Recovery>> {
        self.writable()?;
        let _lock = self.lock()?;
        self.recover_locked(force)
    }

    fn recover_locked(&self, force: bool) -> Result<Vec<Recovery>> {
        let mut done = Vec::new();
        for (id, path) in self.journals()? {
            let blocked = |why: String| Recovery::Blocked(id.clone(), why);
            let journal = match self.read_journal(&path) {
                Ok(j) => j,
                Err(e) => {
                    done.push(blocked(e.message));
                    continue;
                }
            };
            if journal.host != fsio::host_token() && !force {
                done.push(blocked("interrupted on another computer".into()));
                continue;
            }
            let staging = self.internal(&format!("staging/{id}"))?;
            if journal.state == COMMITTED {
                self.finish(&id, &journal, &staging, &path)?;
                done.push(Recovery::Completed(id));
            } else {
                match self.roll_back(&id, &journal, &staging) {
                    Ok(()) => {
                        self.step()?;
                        std::fs::remove_file(&path)?;
                        let _ = std::fs::remove_dir_all(&staging);
                        done.push(Recovery::RolledBack(id));
                    }
                    Err(e) if self.crashed() => return Err(e),
                    Err(e) => done.push(blocked(e.message)),
                }
            }
        }
        self.collect_staging()?;
        Ok(done)
    }

    /// Removes staging folders of runs that died before publishing.
    fn collect_staging(&self) -> Result<()> {
        let dir = self.internal("staging")?;
        let Ok(entries) = std::fs::read_dir(&dir) else {
            return Ok(());
        };
        for entry in entries.flatten() {
            let id = entry.file_name().to_string_lossy().into_owned();
            let kind = entry.file_type()?;
            let journal = self.internal(&format!("journal/{id}.json"))?;
            if kind.is_dir() && !journal.exists() && !fsio::is_locked(&entry.path().join("alive")) {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
        Ok(())
    }

    /// Where a journal entry may write. Journals are untrusted input too.
    fn target(&self, rel: &str) -> Result<PathBuf> {
        if paths::is_private(rel) {
            return Err(Error::path(format!("{rel:?} is reserved")));
        }
        paths::resolve_for_write(&self.root, rel)
    }

    fn temp_for(target: &Path, id: &str, index: usize) -> PathBuf {
        target.with_file_name(format!("{}{id}-{index}", fsio::TEMP_PREFIX))
    }

    fn roll_back(&self, id: &str, journal: &Journal, staging: &Path) -> Result<()> {
        // Verify everything first, so a refusal leaves the files as they are.
        let mut restore = Vec::new();
        for (i, entry) in journal.entries.iter().enumerate() {
            let target = self.target(&entry.path)?;
            let _ = std::fs::remove_file(Self::temp_for(&target, id, i));
            let now = fsio::hash_if_present(&target)?;
            if now == entry.old_hash {
                continue;
            }
            if now.as_ref().is_some_and(|h| *h != entry.new_hash) {
                return Err(Error::conflict(format!(
                    "{:?} changed after the interruption",
                    entry.path
                )));
            }
            let backup = staging.join("old").join(i.to_string());
            if entry.old_hash.is_some() && fsio::hash_if_present(&backup)? != entry.old_hash {
                return Err(Error::conflict(format!(
                    "the saved copy of {:?} is missing or damaged",
                    entry.path
                )));
            }
            restore.push((i, entry, target, backup));
        }
        for (i, entry, target, backup) in restore {
            self.step()?;
            if entry.old_hash.is_some() {
                let mut source = std::fs::File::open(backup)?;
                fsio::replace_via(&Self::temp_for(&target, id, i), &target, &mut source)?;
            } else {
                match fsio::busy_retry(|| std::fs::remove_file(&target)) {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                    _ => {}
                }
            }
        }
        Ok(())
    }

    /// Keeps the replaced files as history and removes the journal.
    fn finish(&self, id: &str, journal: &Journal, staging: &Path, path: &Path) -> Result<()> {
        let history = self.internal_dir("history")?.join(id);
        let old = staging.join("old");
        self.step()?;
        if old.exists() {
            std::fs::create_dir_all(&history)?;
            fsio::write_durable(
                &history.join("record.json"),
                &json::canonical(
                    &serde_json::to_value(journal).map_err(|e| Error::input(e.to_string()))?,
                ),
            )?;
            self.step()?;
            fsio::busy_retry(|| std::fs::rename(&old, history.join("old")))?;
        }
        self.step()?;
        std::fs::remove_file(path)?;
        let _ = std::fs::remove_dir_all(staging);
        self.prune_history()?;
        Ok(())
    }

    /// History records, newest first: `(id, artifacts, journal)`.
    fn history(&self) -> Result<Vec<(PathBuf, Journal)>> {
        let dir = self.internal("history")?;
        let Ok(entries) = std::fs::read_dir(&dir) else {
            return Ok(Vec::new());
        };
        let mut dirs: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
        // Ids start with a fixed-width time stamp.
        dirs.sort_by(|a, b| b.cmp(a));
        Ok(dirs
            .into_iter()
            .filter_map(|d| {
                let journal = self.read_journal(&d.join("record.json")).ok()?;
                Some((d, journal))
            })
            .collect())
    }

    fn prune_history(&self) -> Result<()> {
        let limit = self
            .settings()
            .ok()
            .flatten()
            .and_then(|s| s.value.history_limit)
            .unwrap_or(1) as usize;
        let mut kept: BTreeMap<String, usize> = BTreeMap::new();
        for (dir, journal) in self.history()? {
            // Manifest entries do not count; only replaced outputs do.
            let mut needed = false;
            for (i, _) in journal
                .entries
                .iter()
                .enumerate()
                .take(journal.artifacts.len())
            {
                if journal.entries[i].old_hash.is_some() {
                    let count = kept.entry(journal.artifacts[i].clone()).or_default();
                    needed |= *count < limit;
                    *count += 1;
                }
            }
            if !needed {
                let _ = std::fs::remove_dir_all(dir);
            }
        }
        Ok(())
    }

    /// The saved file that an artifact's last publication replaced, and its hash.
    pub fn previous_output(&self, id: &str) -> Result<Option<(PathBuf, String)>> {
        for (dir, journal) in self.history()? {
            let index = journal.artifacts.iter().position(|a| a == id);
            if let Some((i, Some(hash))) =
                index.and_then(|i| journal.entries.get(i).map(|e| (i, e.old_hash.clone())))
            {
                return Ok(Some((dir.join("old").join(i.to_string()), hash)));
            }
        }
        Ok(None)
    }
}

impl Publication<'_> {
    pub fn generation_id(&self) -> &str {
        &self.id
    }

    fn index(&self, artifact: &str) -> Result<usize> {
        self.outputs
            .iter()
            .position(|o| o.manifest.artifact_id == artifact)
            .ok_or_else(|| Error::input(format!("{artifact} is not part of this publication")))
    }

    /// Records how `artifact` was generated, when that is only known once it
    /// has been computed.
    pub fn set_configuration(&mut self, artifact: &str, configuration: Extra) -> Result<()> {
        let index = self.index(artifact)?;
        self.outputs[index]
            .manifest
            .generation
            .get_or_insert_with(Default::default)
            .configuration = Some(configuration);
        Ok(())
    }

    /// Where the producer writes the new file of `artifact`.
    pub fn staged_path(&self, artifact: &str) -> Result<PathBuf> {
        Ok(self
            .staging
            .join("new")
            .join(self.index(artifact)?.to_string()))
    }

    pub fn stage(&self, artifact: &str, bytes: &[u8]) -> Result<()> {
        fsio::write_durable(&self.staged_path(artifact)?, bytes)
    }

    /// Also replace files that were edited by hand or that no manifest recorded.
    /// Raw datasets are never replaced.
    pub fn allow_overwrite(&mut self) {
        self.overwrite = true;
    }

    /// For files the user authors, such as an imported dataset and its
    /// metadata, that must appear together: no generation is recorded, files
    /// that are not raw datasets are replaced, and a file that already holds the
    /// staged bytes is left alone. A raw dataset is still never changed.
    pub fn as_sources(&mut self) {
        self.sources = true;
        self.overwrite = true;
    }

    /// Records a failed run. Published files stay as they are.
    pub fn fail(self, message: &str) -> Result<()> {
        let runs = self.ws.internal_dir("runs")?;
        for output in &self.outputs {
            let failure = Failure {
                message: message.chars().take(2000).collect(),
                at: fsio::now(),
                inputs: output.inputs.clone(),
            };
            let value = serde_json::to_value(failure).map_err(|e| Error::input(e.to_string()))?;
            fsio::atomic_write(
                &runs.join(format!("{}.failure.json", output.manifest.artifact_id)),
                &json::canonical(&value),
            )?;
        }
        let _ = std::fs::remove_dir_all(&self.staging);
        Ok(())
    }

    /// Publishes every staged file and manifest as one generation. Fails with
    /// `Conflict`, changing nothing, if a manifest or an input changed since
    /// [`Workspace::begin`].
    pub fn commit(self) -> Result<String> {
        let ws = self.ws;
        let result = self.publish();
        if result.is_err() && !ws.crashed() && !self.journal_path()?.exists() {
            let _ = std::fs::remove_dir_all(&self.staging);
        }
        result
    }

    fn journal_path(&self) -> Result<PathBuf> {
        self.ws.internal(&format!("journal/{}.json", self.id))
    }

    /// Validates the staged files and returns the new manifests.
    fn prepare(&self) -> Result<Vec<Manifest>> {
        let ws = self.ws;
        let catalog = ws.load()?;
        let members: Vec<String> = self
            .outputs
            .iter()
            .map(|o| o.manifest.artifact_id.clone())
            .collect();
        let mut new_hashes = BTreeMap::new();
        let mut sets = Vec::new();
        for (i, output) in self.outputs.iter().enumerate() {
            let m = &output.manifest;
            let staged = self.staging.join("new").join(i.to_string());
            let is_file = std::fs::symlink_metadata(&staged).is_ok_and(|s| s.is_file());
            if !is_file {
                return Err(Error::input(format!(
                    "no output staged for {}",
                    m.artifact_id
                )));
            }
            if m.path.ends_with(".values.json") {
                let bytes = fsio::read_limited(&staged, json::MAX_METADATA)?;
                sets.push(ValueSet::from_json(&bytes)?);
            }
            new_hashes.insert(m.artifact_id.clone(), fsio::hash_file(&staged)?);
        }
        let others = ws.value_sets(&catalog);
        let others = others.iter().filter(|(id, _)| !members.contains(id));
        let twice = values::collisions(sets.iter().chain(others.map(|(_, s)| s)));
        if let Some(name) = twice.first() {
            return Err(Error::conflict(format!(
                "macro \\{name} is already defined"
            )));
        }

        let mut graph = catalog.graph();
        for output in &self.outputs {
            let m = &output.manifest;
            for dep in catalog.inputs_of(&m.artifact_id, m) {
                graph.add_edge(&dep, &m.artifact_id);
            }
        }
        if let Some(cycle) = graph.find_cycle() {
            if cycle.0.iter().any(|id| members.contains(id)) {
                return Err(Error::conflict(cycle.to_string()));
            }
        }

        let mut claimed = BTreeSet::new();
        let mut manifests = Vec::new();
        let now = fsio::now();
        for output in &self.outputs {
            let mut m = output.manifest.clone();
            let id = m.artifact_id.clone();
            let key: Vec<String> = m.path.split('/').map(paths::fold).collect();
            let taken = catalog.artifacts.iter().any(|(other, o)| {
                !members.contains(other)
                    && o.value
                        .path
                        .split('/')
                        .map(paths::fold)
                        .eq(key.iter().cloned())
            });
            if taken || !claimed.insert(key.clone()) {
                return Err(Error::conflict(format!(
                    "{:?} belongs to another artifact",
                    m.path
                )));
            }
            let manifests_dir = &ws.config().directories.manifests;
            if manifests_dir != "."
                && key
                    .join("/")
                    .starts_with(&format!("{}/", paths::fold(manifests_dir)))
            {
                return Err(Error::path(
                    "outputs may not be written among the manifests",
                ));
            }
            let previous = output.previous.as_ref();
            if previous.is_some_and(|p| p.frozen == Some(true)) {
                return Err(Error::conflict(format!("{id} is frozen")));
            }
            ws.check_revision(
                &ws.resolve(&ws.manifest_rel(&id)?)?,
                output.revision.as_ref(),
            )?;
            for (dep, used) in &output.inputs {
                let now = match catalog.artifacts.get(dep) {
                    Some(d) => ws.hash_file(&d.value.path)?,
                    None => None,
                };
                if now.as_ref() != Some(used) {
                    return Err(Error::conflict(format!(
                        "input {dep} changed during the run"
                    )));
                }
            }
            if let Some(current) = ws.hash_file(&m.path)? {
                let raw = m.artifact_type == "rawDataset"
                    || previous.is_some_and(|p| p.artifact_type == "rawDataset");
                let ours = previous.is_some_and(|p| {
                    p.generation.as_ref().is_some_and(Generation::is_produced)
                        && p.path == m.path
                        && p.content_hash.as_ref() == Some(&current)
                });
                let same = self.sources && new_hashes.get(&id) == Some(&current);
                if !same && (raw || (!ours && !self.overwrite)) {
                    return Err(Error::conflict(format!(
                        "{:?} exists and was not generated as it is; not replaced",
                        m.path
                    )));
                }
            }
            let mut inputs = output.inputs.clone();
            for dep in catalog.inputs_of(&id, &m) {
                if let Some(h) = new_hashes.get(&dep) {
                    inputs.insert(dep, h.clone());
                }
            }
            if !self.sources {
                let mut generation = m.generation.take().unwrap_or_default();
                generation.generation_id = Some(self.id.clone());
                generation.generated_at = Some(now.clone());
                generation.inputs = inputs;
                generation.members = members.clone();
                m.generation = Some(generation);
            }
            m.content_hash = new_hashes.get(&id).cloned();
            m.created_at = previous
                .and_then(|p| p.created_at.clone())
                .or(m.created_at)
                .or_else(|| Some(now.clone()));
            m.modified_at = Some(now.clone());
            manifests.push(m);
        }
        Ok(manifests)
    }

    fn publish(&self) -> Result<String> {
        let ws = self.ws;
        ws.writable()?;
        let _lock = ws.lock()?;
        ws.recover_locked(false)?;
        if !ws.journals()?.is_empty() {
            return Err(Error::conflict(
                "an interrupted publication needs attention",
            ));
        }
        let manifests = self.prepare()?;

        // Outputs first, manifests after them, in the same order.
        let mut entries = Vec::new();
        let count = manifests.len();
        for (i, m) in manifests.iter().enumerate() {
            entries.push(Entry {
                path: m.path.clone(),
                new_hash: m.content_hash.clone().unwrap_or_default(),
                old_hash: ws.hash_file(&m.path)?,
            });
            let bytes = m.to_json()?;
            fsio::write_durable(
                &self.staging.join("new").join((count + i).to_string()),
                &bytes,
            )?;
        }
        for (i, m) in manifests.iter().enumerate() {
            let rel = ws.manifest_rel(&m.artifact_id)?;
            entries.push(Entry {
                new_hash: fsio::hash_file(&self.staging.join("new").join((count + i).to_string()))?,
                old_hash: ws.hash_file(&rel)?,
                path: rel,
            });
        }
        std::fs::create_dir_all(self.staging.join("old"))?;
        let mut targets = Vec::new();
        for (i, entry) in entries.iter().enumerate() {
            let target = ws.target(&entry.path)?;
            if let Some(dir) = target.parent() {
                std::fs::create_dir_all(dir)?;
            }
            if entry.old_hash.is_some() {
                ws.step()?;
                let backup = self.staging.join("old").join(i.to_string());
                fsio::copy_durable(&target, &backup)?;
                if Some(fsio::hash_file(&backup)?) != entry.old_hash {
                    return Err(Error::conflict(format!("{:?} changed", entry.path)));
                }
            }
            targets.push(target);
        }
        fsio::sync_dir(&self.staging.join("new"));
        fsio::sync_dir(&self.staging.join("old"));

        let mut journal = Journal {
            schema_version: crate::SCHEMA_VERSION.into(),
            state: PREPARED.into(),
            host: fsio::host_token(),
            artifacts: manifests.iter().map(|m| m.artifact_id.clone()).collect(),
            entries,
        };
        ws.internal_dir("journal")?;
        let path = self.journal_path()?;
        let write = |journal: &Journal| -> Result<()> {
            let value = serde_json::to_value(journal).map_err(|e| Error::input(e.to_string()))?;
            fsio::atomic_write(&path, &json::canonical(&value))
        };
        ws.step()?;
        write(&journal)?;

        let replace = || -> Result<()> {
            for (i, (entry, target)) in journal.entries.iter().zip(&targets).enumerate() {
                ws.step()?;
                if fsio::hash_if_present(target)? != entry.old_hash {
                    return Err(Error::conflict(format!("{:?} changed", entry.path)));
                }
                if entry.old_hash.as_ref() == Some(&entry.new_hash) {
                    continue;
                }
                let temp = Workspace::temp_for(target, &self.id, i);
                let mut source = std::fs::File::open(self.staging.join("new").join(i.to_string()))?;
                fsio::replace_via(&temp, target, &mut source)?;
            }
            ws.step()
        };
        let committed = replace().and_then(|()| {
            journal.state = COMMITTED.into();
            write(&journal)?;
            if ws.fail_commit.swap(false, Ordering::SeqCst) {
                return Err(Error::new(
                    Code::Io,
                    "simulated error after the commit record",
                ));
            }
            Ok(())
        });
        if let Err(e) = committed {
            // Undo at once if possible; otherwise the journal stays for later.
            // The record on disk may already say committed, so it must say
            // prepared before any file is restored. If it cannot be written,
            // nothing is touched and recovery follows whatever it says.
            if !ws.crashed() {
                journal.state = PREPARED.into();
                if write(&journal).is_ok()
                    && ws.roll_back(&self.id, &journal, &self.staging).is_ok()
                {
                    std::fs::remove_file(&path)?;
                }
            }
            return Err(e);
        }
        for m in &manifests {
            let failure = ws.internal(&format!("runs/{}.failure.json", m.artifact_id))?;
            let _ = std::fs::remove_file(failure);
        }
        // The generation is published; a failing cleanup is finished by recovery.
        if let Err(e) = ws.finish(&self.id, &journal, &self.staging, &path) {
            if ws.crashed() {
                return Err(e);
            }
        }
        Ok(self.id.clone())
    }
}
