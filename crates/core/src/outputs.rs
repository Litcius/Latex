//! What Litcius may treat as its own build output.
//!
//! `.litcius/...` is private. Any other build directory belongs to the user: it
//! is accepted only while it holds no files (or was accepted before), and only
//! files a compiler is seen to create there count as output. The record lives in
//! the application data directory, so a project cannot forge it.
use crate::config::is_private_build_dir;
use crate::error::{CoreError, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::Path;

#[derive(Default, Serialize, Deserialize)]
pub struct Outputs {
    dirs: BTreeSet<String>,
    pub files: BTreeSet<String>,
}

impl Outputs {
    pub fn load(keep_dir: &Path) -> Self {
        std::fs::read(keep_dir.join("outputs.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, keep_dir: &Path) -> Result<()> {
        std::fs::create_dir_all(keep_dir)?;
        crate::fsops::atomic_write(&keep_dir.join("outputs.json"), &serde_json::to_vec(self)?)
    }

    /// Refuses a user directory that already has files in it.
    pub fn check(&self, root: &Path, dir: &str) -> Result<()> {
        if is_private_build_dir(dir) || self.dirs.contains(dir) {
            return Ok(());
        }
        let path = crate::paths::resolve(root, dir)?;
        if path.is_file() || !files_below(root, &path).is_empty() {
            return Err(CoreError::invalid_path(format!(
                "{dir:?} already contains files; choose an empty or new build directory"
            )));
        }
        Ok(())
    }

    pub fn claim(&mut self, dir: &str) {
        if !is_private_build_dir(dir) {
            self.dirs.insert(dir.to_string());
        }
    }
}

/// Project-relative paths of the files below `dir`.
pub fn files_below(root: &Path, dir: &Path) -> BTreeSet<String> {
    crate::fsops::walk(dir, None)
        .into_iter()
        .filter_map(|(path, _)| crate::paths::to_relative(root, &path))
        .collect()
}
