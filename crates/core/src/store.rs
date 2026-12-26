//! Application data: trust, recents and recovery. Never stored in a project.
use crate::error::Result;
use crate::fsops::{atomic_write, hash, now_rfc3339};
use crate::origin::Written;
use crate::types::{RecentProject, RecoveryEntry, Rev};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// When the folder was made, where the file system records it.
fn born(path: &Path) -> Option<u128> {
    let created = std::fs::metadata(path).and_then(|m| m.created()).ok()?;
    Some(
        created
            .duration_since(std::time::UNIX_EPOCH)
            .ok()?
            .as_nanos(),
    )
}

pub struct Store {
    pub dir: PathBuf,
    lock: Mutex<()>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Recovery {
    path: String,
    text: String,
    base_rev: Option<Rev>,
    saved_at: String,
}

pub fn default_data_dir() -> PathBuf {
    std::env::var_os("LITCIUS_DATA_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            dirs::data_dir()
                .unwrap_or_else(std::env::temp_dir)
                .join("litcius-tex")
        })
}

fn read_json<T: DeserializeOwned + Default>(path: &Path) -> T {
    std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    atomic_write(path, &serde_json::to_vec_pretty(value)?)
}

impl Store {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            lock: Mutex::new(()),
        }
    }

    fn guard(&self) -> std::sync::MutexGuard<'_, ()> {
        self.lock.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The TeX folder chosen by hand.
    pub fn tex_dir(&self) -> Option<PathBuf> {
        let dir: Option<PathBuf> = read_json(&self.dir.join("texdir.json"));
        dir.filter(|d| d.is_absolute())
    }

    pub fn set_tex_dir(&self, dir: Option<&Path>) -> Result<()> {
        let _guard = self.guard();
        write_json(&self.dir.join("texdir.json"), &dir)
    }

    pub fn is_trusted(&self, root: &str) -> bool {
        read_json::<Vec<String>>(&self.dir.join("trust.json"))
            .iter()
            .any(|r| r == root)
    }

    pub fn set_trusted(&self, root: &str, trusted: bool) -> Result<()> {
        let _g = self.guard();
        let file = self.dir.join("trust.json");
        let mut roots: Vec<String> = read_json(&file);
        roots.retain(|r| r != root);
        if trusted {
            roots.push(root.to_string());
        }
        write_json(&file, &roots)
    }

    /// Whether Litcius itself made this folder. Its creation time is kept, so
    /// that another folder later put at the same path does not count.
    pub fn is_created_here(&self, root: &Path) -> bool {
        let entry = (root.to_string_lossy().into_owned(), born(root));
        read_json::<Vec<(String, Option<u128>)>>(&self.dir.join("created.json")).contains(&entry)
    }

    pub fn set_created_here(&self, root: &Path, created: bool) -> Result<()> {
        let _g = self.guard();
        let file = self.dir.join("created.json");
        let mut list: Vec<(String, Option<u128>)> = read_json(&file);
        let path = root.to_string_lossy().into_owned();
        list.retain(|(r, _)| *r != path);
        if created {
            list.push((path, born(root)));
        }
        write_json(&file, &list)
    }

    fn written_file(&self, project: &str) -> PathBuf {
        self.dir.join("written").join(format!("{project}.json"))
    }

    /// What Litcius itself wrote into a project it created; see `origin`.
    pub fn written(&self, project: &str) -> Written {
        read_json(&self.written_file(project))
    }

    pub fn add_written(&self, project: &str, path: &str, rev: String) -> Result<()> {
        let _g = self.guard();
        let mut written = self.written(project);
        crate::origin::add(&mut written, path, rev);
        write_json(&self.written_file(project), &written)
    }

    pub fn forget_written(&self, project: &str) {
        let _ = std::fs::remove_file(self.written_file(project));
    }

    pub fn recent(&self) -> Vec<RecentProject> {
        read_json(&self.dir.join("recent.json"))
    }

    pub fn add_recent(&self, root: &str, name: &str) -> Result<()> {
        let _g = self.guard();
        let mut list = self.recent();
        list.retain(|r| r.root != root);
        list.insert(
            0,
            RecentProject {
                root: root.into(),
                name: name.into(),
                opened_at: now_rfc3339(),
            },
        );
        list.truncate(20);
        write_json(&self.dir.join("recent.json"), &list)
    }

    fn recovery_file(&self, project: &str, path: &str) -> PathBuf {
        self.dir
            .join("recovery")
            .join(project)
            .join(format!("{}.json", hash(path.as_bytes())))
    }

    pub fn recovery_save(
        &self,
        project: &str,
        path: &str,
        text: String,
        base_rev: Option<Rev>,
    ) -> Result<()> {
        let entry = Recovery {
            path: path.into(),
            text,
            base_rev,
            saved_at: now_rfc3339(),
        };
        write_json(&self.recovery_file(project, path), &entry)
    }

    /// `disk_rev` is filled in by the caller.
    pub fn recovery_list(&self, project: &str) -> Vec<RecoveryEntry> {
        let Ok(entries) = std::fs::read_dir(self.dir.join("recovery").join(project)) else {
            return Vec::new();
        };
        let mut list: Vec<RecoveryEntry> = entries
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| serde_json::from_slice::<Recovery>(&std::fs::read(e.path()).ok()?).ok())
            .map(|r| RecoveryEntry {
                path: r.path,
                text: r.text,
                base_rev: r.base_rev,
                saved_at: r.saved_at,
                disk_rev: None,
            })
            .collect();
        list.sort_by(|a, b| a.path.cmp(&b.path));
        list
    }

    pub fn recovery_discard(&self, project: &str, path: &str) -> Result<()> {
        match std::fs::remove_file(self.recovery_file(project, path)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }
}
