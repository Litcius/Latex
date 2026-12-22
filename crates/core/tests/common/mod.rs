#![allow(dead_code)]
use litcius_core::{Core, CoreEvent, CoreOptions, ProjectInfo};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub struct Env {
    pub dir: tempfile::TempDir,
    pub root: PathBuf,
    pub core: Arc<Core>,
    pub events: Arc<Mutex<Vec<CoreEvent>>>,
}

pub fn env() -> Env {
    let dir = tempfile::tempdir().unwrap();
    let root = dunce::canonicalize(dir.path()).unwrap();
    let events: Arc<Mutex<Vec<CoreEvent>>> = Arc::default();
    let sink = events.clone();
    let options = CoreOptions {
        data_dir: root.join("data"),
        os_trash: false,
        ..Default::default()
    };
    let core = Arc::new(Core::new(
        options,
        Arc::new(move |e| sink.lock().unwrap().push(e)),
    ));
    Env {
        dir,
        root,
        core,
        events,
    }
}

impl Env {
    pub fn call(&self, name: &str, args: Value) -> Result<Value, litcius_core::CoreError> {
        self.core.dispatch(name, args)
    }

    pub fn path(&self, rel: &str) -> String {
        self.root.join(rel).to_string_lossy().into_owned()
    }

    /// Writes files into a fresh folder and opens it.
    /// An untrusted project that compiles. On Windows that is only one started
    /// in Litcius, so it is made that way before the files are put in.
    pub fn project(&self, name: &str, files: &[(&str, &str)]) -> ProjectInfo {
        let dir = self.root.join(name);
        if cfg!(windows) && !dir.exists() {
            return self.own(name, files);
        }
        self.opened(name, files)
    }

    /// A project started in Litcius whose files were written with it.
    pub fn own(&self, name: &str, files: &[(&str, &str)]) -> ProjectInfo {
        let dir = self.root.join(name);
        {
            let parent = dir.parent().unwrap();
            std::fs::create_dir_all(parent).unwrap();
            let leaf = dir.file_name().unwrap().to_string_lossy();
            let made = self
                .core
                .project_create(&parent.to_string_lossy(), &leaf, "blank")
                .unwrap();
            self.core.project_close(&made.id);
            let made = self.core.project_open(&self.path(name)).unwrap();
            for entry in std::fs::read_dir(&dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    std::fs::remove_dir_all(path).unwrap();
                } else {
                    std::fs::remove_file(path).unwrap();
                }
            }
            for (rel, text) in files {
                // Git's folder is not something the editor writes.
                if rel.starts_with(".git/") {
                    std::fs::create_dir_all(dir.join(rel).parent().unwrap()).unwrap();
                    std::fs::write(dir.join(rel), text).unwrap();
                } else {
                    self.core
                        .fs_write_text(&made.id, rel, text, None, None)
                        .unwrap();
                }
            }
        }
        self.core.project_open(&self.path(name)).unwrap()
    }

    /// Changes a file as the editor does.
    pub fn edit(&self, id: &str, path: &str, text: &str) {
        let rev = self.core.fs_read_text(id, path).unwrap().rev;
        self.core
            .fs_write_text(id, path, text, Some(&rev), None)
            .unwrap();
    }

    /// A folder from elsewhere, opened as it is.
    pub fn opened(&self, name: &str, files: &[(&str, &str)]) -> ProjectInfo {
        for (rel, text) in files {
            let path = self.root.join(name).join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        std::fs::create_dir_all(self.root.join(name)).unwrap();
        self.core.project_open(&self.path(name)).unwrap()
    }

    /// For projects from elsewhere that a test only wants compiled.
    pub fn trust_on_windows(&self, id: &str) {
        if cfg!(windows) {
            self.trust(id);
        }
    }

    pub fn trust(&self, id: &str) {
        self.core.project_set_trust(id, true).unwrap();
    }
}

pub fn zip(path: &Path, entries: &[(&str, &[u8])], symlinks: &[(&str, &str)]) {
    let mut w = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
    let options = zip::write::SimpleFileOptions::default();
    for (name, data) in entries {
        w.start_file(*name, options).unwrap();
        w.write_all(data).unwrap();
    }
    for (name, target) in symlinks {
        w.add_symlink(*name, *target, options).unwrap();
    }
    w.finish().unwrap();
}

/// Skips TeX tests visibly, or fails them when LITCIUS_REQUIRE_TEX=1.
pub fn tex(tools: &[&str]) -> bool {
    let missing: Vec<&&str> = tools
        .iter()
        .filter(|t| litcius_core::toolchain::find(t).is_none())
        .collect();
    if missing.is_empty() {
        return true;
    }
    assert!(
        std::env::var("LITCIUS_REQUIRE_TEX").as_deref() != Ok("1"),
        "LITCIUS_REQUIRE_TEX=1 but missing {missing:?}"
    );
    // Written directly so the test harness does not capture it.
    let _ = writeln!(std::io::stderr(), "SKIPPED TeX test: missing {missing:?}");
    false
}

pub fn args(id: &str) -> Value {
    json!({ "projectId": id })
}

/// A directory link: a symlink, or on Windows a junction, which needs no
/// privileges. `target` must be absolute.
pub fn link_dir(target: &Path, link: &Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
    #[cfg(windows)]
    {
        // `cmd` would read a forward slash as the start of a switch.
        let native = |p: &Path| p.components().collect::<PathBuf>();
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(native(link))
            .arg(native(target))
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success(), "mklink /J failed for {link:?}");
    }
}
