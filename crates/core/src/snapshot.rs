//! Content-addressed project snapshots in the application data directory.
use crate::error::{CoreError, Result};
use crate::fsops::{atomic_write, atomic_write_if, hash, now_rfc3339, unique_id, walk};
use crate::types::{Snapshot, SnapshotReason};
use crate::Code;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize)]
struct Manifest {
    info: Snapshot,
    files: Vec<(String, String)>,
}

pub struct Snapshots {
    dir: PathBuf,
}

impl Snapshots {
    pub fn new(data: &Path, project: &str) -> Self {
        Self {
            dir: data.join("snapshots").join(project),
        }
    }

    fn manifest(&self, id: &str) -> Result<Manifest> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
            return Err(CoreError::invalid_input("malformed snapshot id"));
        }
        let bytes = crate::retry::read(self.dir.join("index").join(format!("{id}.json")))
            .map_err(|_| CoreError::not_found(format!("snapshot {id} not found")))?;
        Ok(serde_json::from_slice(&bytes)?)
    }

    fn blob(&self, rev: &str) -> PathBuf {
        self.dir.join("blobs").join(rev)
    }

    pub fn create(
        &self,
        root: &Path,
        generated: &BTreeSet<String>,
        label: Option<String>,
        reason: SnapshotReason,
    ) -> Result<Snapshot> {
        std::fs::create_dir_all(self.dir.join("index"))?;
        std::fs::create_dir_all(self.dir.join("blobs"))?;
        let mut files = Vec::new();
        for (path, rel) in walk(root, None) {
            if generated.contains(&rel) {
                continue;
            }
            let bytes = crate::retry::read(&path)?;
            let rev = hash(&bytes);
            let blob = self.blob(&rev);
            if !blob.is_file() {
                atomic_write(&blob, &bytes)?;
            }
            files.push((rel, rev));
        }
        let info = Snapshot {
            id: unique_id(),
            created_at: now_rfc3339(),
            label,
            reason,
            file_count: files.len(),
        };
        let manifest = Manifest {
            info: info.clone(),
            files,
        };
        atomic_write(
            &self.dir.join("index").join(format!("{}.json", info.id)),
            &serde_json::to_vec(&manifest)?,
        )?;
        Ok(info)
    }

    /// Newest first.
    pub fn list(&self) -> Vec<Snapshot> {
        let Ok(entries) = std::fs::read_dir(self.dir.join("index")) else {
            return Vec::new();
        };
        let mut list: Vec<Snapshot> = entries
            .flatten()
            .filter_map(|e| {
                serde_json::from_slice::<Manifest>(&crate::retry::read(e.path()).ok()?).ok()
            })
            .map(|m| m.info)
            .collect();
        list.sort_by(|a, b| b.id.cmp(&a.id));
        list
    }

    pub fn files(&self, id: &str) -> Result<Vec<String>> {
        Ok(self.manifest(id)?.files.into_iter().map(|f| f.0).collect())
    }

    pub fn read(&self, id: &str, path: &str) -> Result<Vec<u8>> {
        let manifest = self.manifest(id)?;
        let (_, rev) = manifest
            .files
            .iter()
            .find(|f| f.0 == path)
            .ok_or_else(|| CoreError::not_found(format!("{path} is not in this snapshot")))?;
        Ok(crate::retry::read(self.blob(rev))?)
    }

    /// Snapshots the current state, then makes the project match `id`.
    pub fn restore(&self, root: &Path, generated: &BTreeSet<String>, id: &str) -> Result<()> {
        let manifest = self.manifest(id)?;
        // Verify every blob before touching anything.
        for (_, rev) in &manifest.files {
            if !self.blob(rev).is_file() {
                return Err(CoreError::not_found("snapshot data is incomplete"));
            }
        }
        let before = self.create(root, generated, None, SnapshotReason::BeforeRestore)?;
        let saved = self.manifest(&before.id)?;
        let wanted: HashSet<&str> = manifest.files.iter().map(|f| f.0.as_str()).collect();
        // Only files captured by the safety snapshot are ever removed.
        // A file that another program wrote since the safety snapshot is left
        // alone: restoring again takes a snapshot that includes it.
        let changed = |rel: &str| {
            CoreError::new(
                Code::Conflict,
                format!("{rel} changed while restoring; restore again"),
            )
        };
        let taken: HashMap<&str, &str> = saved
            .files
            .iter()
            .map(|f| (f.0.as_str(), f.1.as_str()))
            .collect();
        for (rel, rev) in saved
            .files
            .iter()
            .filter(|f| !wanted.contains(f.0.as_str()))
        {
            let path = crate::paths::resolve_entry(root, rel)?;
            if crate::retry::read(&path).is_ok_and(|b| hash(&b) != *rev) {
                return Err(changed(rel));
            }
            crate::retry::remove_file(path)?;
        }
        for (rel, rev) in &manifest.files {
            let target = crate::paths::resolve(root, rel)?;
            if crate::retry::read(&target).is_ok_and(|b| hash(&b) == *rev) {
                continue;
            }
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let bytes = crate::retry::read(self.blob(rev))?;
            if !atomic_write_if(&target, &bytes, taken.get(rel.as_str()).copied())? {
                return Err(changed(rel));
            }
        }
        Ok(())
    }
}
