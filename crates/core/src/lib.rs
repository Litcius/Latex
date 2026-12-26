//! Litcius TeX core: everything behind the backend contract, without any UI.
pub mod build;
pub mod commit;
pub mod config;
mod dispatch;
pub mod error;
pub mod event;
pub mod fsops;
pub mod layout;
pub mod logparse;
pub mod origin;
mod outputs;
pub mod paths;
mod preview;
pub mod process;
pub mod retry;
pub mod rootdoc;
pub mod search;
pub mod snapshot;
pub mod store;
pub mod synctex;
mod synctex_names;
pub mod templates;
pub mod toolchain;
pub mod types;
pub mod watch;
pub mod zipio;

pub use error::{Code, CoreError, Result};
pub use event::{CoreEvent, EventSink};
pub use types::*;

use crate::build::Ownership;
use base64::Engine as _;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

const MAX_TEXT: u64 = 32 << 20;
const MAX_BINARY: u64 = 256 << 20;
const MAX_STANDALONE: usize = 1 << 20;

pub struct CoreOptions {
    pub data_dir: PathBuf,
    /// Delete to the OS trash; otherwise into `.litcius/trash`.
    pub os_trash: bool,
    pub zip_limits: zipio::ZipLimits,
}

impl Default for CoreOptions {
    fn default() -> Self {
        Self {
            data_dir: store::default_data_dir(),
            os_trash: std::env::var_os("LITCIUS_NO_OS_TRASH").is_none(),
            zip_limits: Default::default(),
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

struct Project {
    id: String,
    root: PathBuf,
    write_lock: Mutex<()>,
    build_lock: Mutex<()>,
    /// Builds waiting for `build_lock`: no preview takes it before them.
    builds_waiting: AtomicUsize,
    cancel: Mutex<Arc<AtomicBool>>,
    /// Stops a layout pass; a build takes precedence over it.
    layout: Mutex<Arc<AtomicBool>>,
    _watch: Option<watch::WatchHandle>,
}

impl Project {
    /// Reads a file for the editor. On Windows a file is briefly absent while
    /// a save or a merge replaces it, so "not found" is asked again once no
    /// write of ours is under way.
    fn read_settled(&self, rel: &str, limit: u64) -> Result<Vec<u8>> {
        match self.file(rel, limit) {
            Err(e) if e.code == Code::NotFound => {
                let _writes = lock(&self.write_lock);
                self.file(rel, limit)
            }
            other => other,
        }
    }

    fn file(&self, rel: &str, limit: u64) -> Result<Vec<u8>> {
        let path = paths::resolve(&self.root, rel)?;
        let meta = std::fs::metadata(&path)
            .map_err(|_| CoreError::not_found(format!("{rel} does not exist")))?;
        if !meta.is_file() {
            return Err(CoreError::invalid_input(format!("{rel} is not a file")));
        }
        if meta.len() > limit {
            return Err(CoreError::invalid_input(format!("{rel} is too large")));
        }
        Ok(retry::read(path)?)
    }
}

fn absolute(path: &str) -> Result<PathBuf> {
    let path = PathBuf::from(path);
    if path.is_absolute() {
        Ok(path)
    } else {
        Err(CoreError::invalid_path("an absolute path is required"))
    }
}

pub struct Core {
    store: store::Store,
    options: CoreOptions,
    sink: Arc<dyn EventSink>,
    projects: Mutex<HashMap<String, Arc<Project>>>,
    previews: preview::Previews,
    /// One standalone compilation at a time; the flag stops it on exit.
    standalone: Mutex<()>,
    stopping: AtomicBool,
}

#[derive(Debug, serde::Serialize)]
pub struct Binary {
    pub base64: String,
    pub rev: Rev,
}

/// What unpacking a ZIP in a project created.
#[derive(Debug, serde::Serialize)]
pub struct Extracted {
    /// The new files, as project paths.
    pub paths: Vec<String>,
    /// The likeliest main document among them.
    pub main: Option<String>,
}

#[derive(Debug, serde::Serialize)]
pub struct Standalone {
    pub base64: String,
    pub log: String,
}

fn binary(bytes: &[u8]) -> Binary {
    Binary {
        base64: base64::engine::general_purpose::STANDARD.encode(bytes),
        rev: fsops::hash(bytes),
    }
}

impl Core {
    pub fn new(options: CoreOptions, sink: Arc<dyn EventSink>) -> Self {
        let store = store::Store::new(options.data_dir.clone());
        if let Some(dir) = store.tex_dir() {
            toolchain::choose(Some(dir));
        }
        Self {
            store,
            options,
            sink,
            projects: Mutex::new(HashMap::new()),
            previews: preview::Previews::default(),
            standalone: Mutex::new(()),
            stopping: AtomicBool::new(false),
        }
    }

    fn project(&self, id: &str) -> Result<Arc<Project>> {
        lock(&self.projects)
            .get(id)
            .cloned()
            .ok_or_else(|| CoreError::not_found("the project is not open"))
    }

    fn keep_dir(&self, project: &Project) -> PathBuf {
        self.options.data_dir.join("builds").join(&project.id)
    }

    /// Files a compiler created in a user-visible build directory.
    fn generated(&self, project: &Project) -> BTreeSet<String> {
        outputs::Outputs::load(&self.keep_dir(project)).files
    }

    fn info(&self, project: &Project) -> ProjectInfo {
        let config = config::load(&project.root);
        let root = project.root.to_string_lossy().into_owned();
        ProjectInfo {
            id: project.id.clone(),
            name: project_name(&project.root),
            trusted: self.store.is_trusted(&root),
            root_candidates: rootdoc::candidates(&project.root, None),
            root,
            config,
        }
    }

    pub fn project_open(&self, root: &str) -> Result<ProjectInfo> {
        let root = dunce::canonicalize(absolute(root)?)
            .map_err(|_| CoreError::not_found(format!("{root} does not exist")))?;
        if !root.is_dir() {
            return Err(CoreError::invalid_input("a project is a folder"));
        }
        let text = root.to_string_lossy().into_owned();
        let id = project_id(&text);
        // Only now: once it is open, a save of ours may be half way.
        if !lock(&self.projects).contains_key(&id) {
            commit::restore_interrupted(&root);
        }
        let project = lock(&self.projects)
            .entry(id.clone())
            .or_insert_with(|| {
                Arc::new(Project {
                    _watch: watch::start(root.clone(), id.clone(), self.sink.clone()),
                    id: id.clone(),
                    root: root.clone(),
                    write_lock: Mutex::new(()),
                    build_lock: Mutex::new(()),
                    builds_waiting: AtomicUsize::new(0),
                    cancel: Mutex::new(Arc::default()),
                    layout: Mutex::new(Arc::default()),
                })
            })
            .clone();
        self.store.add_recent(&text, &project_name(&root))?;
        Ok(self.info(&project))
    }

    /// A new folder under `parent`; trust left over from an earlier one is revoked.
    fn new_root(&self, parent: &str, name: &str) -> Result<PathBuf> {
        paths::check_name(name)?;
        let parent = dunce::canonicalize(absolute(parent)?)
            .map_err(|_| CoreError::not_found(format!("{parent} does not exist")))?;
        let root = parent.join(name);
        if root.symlink_metadata().is_ok() {
            return Err(CoreError::new(
                Code::Exists,
                format!("{name} already exists"),
            ));
        }
        let text = root.to_string_lossy();
        self.store.set_trusted(&text, false)?;
        self.store.set_created_here(&root, false)?;
        self.store.forget_written(&project_id(&text));
        lock(&self.projects).remove(&project_id(&text));
        // Ignored if absent.
        let _ =
            std::fs::remove_dir_all(self.options.data_dir.join("builds").join(project_id(&text)));
        Ok(root)
    }

    pub fn project_create(&self, parent: &str, name: &str, template: &str) -> Result<ProjectInfo> {
        let files = templates::get(template)
            .ok_or_else(|| CoreError::invalid_input(format!("unknown template {template:?}")))?;
        let root = self.new_root(parent, name)?;
        std::fs::create_dir(&root)?;
        for (rel, content) in files {
            let path = root.join(rel);
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir)?;
            }
            fsops::atomic_write(&path, content.as_bytes())?;
            let id = project_id(&root.to_string_lossy());
            self.store
                .add_written(&id, rel, fsops::hash(content.as_bytes()))?;
        }
        self.store.set_created_here(&root, true)?;
        self.project_open(&root.to_string_lossy())
    }

    pub fn project_import_zip(&self, zip: &str, parent: &str, name: &str) -> Result<ProjectInfo> {
        let root = self.new_root(parent, name)?;
        zipio::import(&absolute(zip)?, &root, self.options.zip_limits)?;
        self.project_open(&root.to_string_lossy())
    }

    pub fn project_export_zip(&self, id: &str, dest: &str) -> Result<usize> {
        let p = self.project(id)?;
        let generated = self.generated(&p);
        let mut files = fsops::walk(&p.root, None);
        files.retain(|(_, rel)| !generated.contains(rel));
        zipio::export(&files, &absolute(dest)?)
    }

    pub fn project_close(&self, id: &str) {
        if let Some(p) = lock(&self.projects).remove(id) {
            lock(&p.cancel).store(true, Ordering::SeqCst);
        }
    }

    pub fn project_recent(&self) -> Vec<RecentProject> {
        self.store.recent()
    }

    pub fn project_set_config(&self, id: &str, config: BuildConfig) -> Result<ProjectInfo> {
        let p = self.project(id)?;
        {
            let _g = lock(&p.write_lock);
            config::check_build_dir(&p.root, &config.build_dir)?;
            // An unchanged directory stays savable; building checks it again.
            if config.build_dir != config::load(&p.root).build_dir {
                outputs::Outputs::load(&self.keep_dir(&p)).check(&p.root, &config.build_dir)?;
            }
            let file = p.root.join(config::CONFIG);
            let base = retry::read(&file).ok().map(|b| fsops::hash(&b));
            config::save(&p.root, &config)?;
            let rev = fsops::hash(&retry::read(&file)?);
            self.note_written(&p, config::CONFIG, base.as_deref(), &rev)?;
        }
        Ok(self.info(&p))
    }

    pub fn project_set_trust(&self, id: &str, trusted: bool) -> Result<ProjectInfo> {
        let p = self.project(id)?;
        self.store.set_trusted(&p.root.to_string_lossy(), trusted)?;
        Ok(self.info(&p))
    }

    pub fn fs_tree(&self, id: &str) -> Result<FileNode> {
        let p = self.project(id)?;
        Ok(fsops::tree(&p.root, None))
    }

    pub fn fs_read_text(&self, id: &str, path: &str) -> Result<TextFile> {
        let bytes = self.project(id)?.read_settled(path, MAX_TEXT)?;
        let (text, encoding) = fsops::decode(&bytes)?;
        Ok(TextFile {
            path: path.into(),
            text,
            rev: fsops::hash(&bytes),
            encoding,
        })
    }

    pub fn fs_read_binary(&self, id: &str, path: &str) -> Result<Binary> {
        Ok(binary(&self.project(id)?.read_settled(path, MAX_BINARY)?))
    }

    /// `base_rev: None` means the file must not exist yet.
    pub fn fs_write_text(
        &self,
        id: &str,
        path: &str,
        text: &str,
        base_rev: Option<&str>,
        encoding: Option<Encoding>,
    ) -> Result<Rev> {
        let p = self.project(id)?;
        let _g = lock(&p.write_lock);
        let target = paths::resolve(&p.root, path)?;
        let current = match retry::read(&target) {
            Ok(bytes) => Some(bytes),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(e.into()),
        };
        let conflict = |disk_rev: Option<Rev>| {
            CoreError::new(Code::Conflict, format!("{path} changed on disk"))
                .with_detail(serde_json::json!({ "diskRev": disk_rev }))
        };
        let disk_rev = current.as_deref().map(fsops::hash);
        if disk_rev.as_deref() != base_rev {
            return Err(conflict(disk_rev));
        }
        let encoding = encoding.unwrap_or_else(|| {
            current
                .and_then(|b| fsops::decode(&b).ok())
                .map_or(Encoding::Utf8, |d| d.1)
        });
        let bytes = fsops::encode(text, encoding)?;
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir)?;
        }
        // Checked again as the file goes into place: writing takes a while.
        if !fsops::atomic_write_if(&target, &bytes, base_rev)? {
            return Err(conflict(retry::read(&target).ok().map(|b| fsops::hash(&b))));
        }
        let rev = fsops::hash(&bytes);
        self.note_written(&p, path, base_rev, &rev)?;
        Ok(rev)
    }

    pub fn fs_write_binary(
        &self,
        id: &str,
        path: &str,
        base64: &str,
        overwrite: bool,
    ) -> Result<Rev> {
        let p = self.project(id)?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(base64)
            .map_err(|e| CoreError::invalid_input(format!("invalid base64: {e}")))?;
        let _g = lock(&p.write_lock);
        let target = paths::resolve(&p.root, path)?;
        if !overwrite && target.exists() {
            return Err(CoreError::new(
                Code::Exists,
                format!("{path} already exists"),
            ));
        }
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir)?;
        }
        if overwrite {
            fsops::atomic_write(&target, &bytes)?;
        } else if !fsops::atomic_write_if(&target, &bytes, None)? {
            return Err(CoreError::new(
                Code::Exists,
                format!("{path} already exists"),
            ));
        }
        Ok(fsops::hash(&bytes))
    }

    /// Unpacks a ZIP that is in the project: into the project root when it
    /// holds nothing else, else into a new folder in `dir`. Nothing is
    /// overwritten and the ZIP stays. What comes out is not recorded as written
    /// by Litcius, so it ends the trust exemption like any import.
    pub fn fs_extract_zip(&self, id: &str, path: &str, dir: &str) -> Result<Extracted> {
        let p = self.project(id)?;
        let _g = lock(&p.write_lock);
        let source = paths::resolve(&p.root, path)?;
        if !source.is_file() {
            return Err(CoreError::not_found(format!("{path} does not exist")));
        }
        let base = match dir {
            "" => p.root.clone(),
            _ => paths::resolve(&p.root, dir)?,
        };
        if !base.is_dir() {
            return Err(CoreError::not_found(format!("{dir} does not exist")));
        }
        let alone = fsops::walk(&p.root, None).iter().all(|(file, rel)| {
            let name = rel.rsplit('/').next().unwrap_or(rel);
            *file == source || [".DS_Store", "Thumbs.db", "desktop.ini"].contains(&name)
        });
        let into = if alone { &p.root } else { &base };
        let staging = into.join(format!("{}{}", fsops::TEMP_PREFIX, fsops::unique_id()));
        let files = zipio::unpack(&source, &staging, self.options.zip_limits)?;
        let main = rootdoc::candidates(&staging, None).into_iter().next();
        let placed = place(&staging, into, alone, path);
        // Gone already when the folder itself was moved.
        let _ = std::fs::remove_dir_all(&staging);
        let folder = placed?;
        let under = |rel: &str| match paths::to_relative(&p.root, &folder) {
            Some(prefix) => format!("{prefix}/{rel}"),
            None => rel.to_string(),
        };
        Ok(Extracted {
            paths: files.iter().map(|f| under(f)).collect(),
            main: main.map(|m| under(&m)),
        })
    }

    pub fn fs_create_dir(&self, id: &str, path: &str) -> Result<()> {
        let p = self.project(id)?;
        let target = paths::resolve(&p.root, path)?;
        if target.exists() {
            return Err(CoreError::new(
                Code::Exists,
                format!("{path} already exists"),
            ));
        }
        Ok(std::fs::create_dir_all(target)?)
    }

    pub fn fs_delete(&self, id: &str, path: &str) -> Result<()> {
        let p = self.project(id)?;
        let _g = lock(&p.write_lock);
        let target = paths::resolve_entry(&p.root, path)?;
        target
            .symlink_metadata()
            .map_err(|_| CoreError::not_found(format!("{path} does not exist")))?;
        if self.options.os_trash && trash::delete(&target).is_ok() {
            return Ok(());
        }
        let bin = paths::resolve(&p.root, ".litcius/trash")?.join(fsops::unique_id());
        std::fs::create_dir_all(&bin)?;
        let name = target.file_name().unwrap_or_default();
        Ok(retry::rename(&target, bin.join(name))?)
    }

    pub fn fs_rename(&self, id: &str, from: &str, to: &str) -> Result<()> {
        let p = self.project(id)?;
        let _g = lock(&p.write_lock);
        let source = paths::resolve_entry(&p.root, from)?;
        let target = paths::resolve_entry(&p.root, to)?;
        source
            .symlink_metadata()
            .map_err(|_| CoreError::not_found(format!("{from} does not exist")))?;
        // A case-only rename on a case-insensitive filesystem targets itself.
        let same = from.to_lowercase() == to.to_lowercase()
            && dunce::canonicalize(&source).ok() == dunce::canonicalize(&target).ok();
        if target.symlink_metadata().is_ok() && !same {
            return Err(CoreError::new(Code::Exists, format!("{to} already exists")));
        }
        if target.starts_with(&source) && !same {
            return Err(CoreError::invalid_input(
                "a folder cannot be moved into itself",
            ));
        }
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir)?;
        }
        Ok(retry::rename(source, target)?)
    }

    pub fn fs_duplicate(&self, id: &str, path: &str) -> Result<String> {
        let p = self.project(id)?;
        let _g = lock(&p.write_lock);
        let source = paths::resolve_entry(&p.root, path)?;
        if !source.exists() {
            return Err(CoreError::not_found(format!("{path} does not exist")));
        }
        let (dir, name) = match path.rsplit_once('/') {
            Some((d, n)) => (format!("{d}/"), n),
            None => (String::new(), path),
        };
        let (stem, ext) = match name.rfind('.') {
            Some(i) if i > 0 && !source.is_dir() => name.split_at(i),
            _ => (name, ""),
        };
        for n in 1..1000 {
            let suffix = if n == 1 {
                "-copy".to_string()
            } else {
                format!("-copy-{n}")
            };
            let candidate = format!("{dir}{stem}{suffix}{ext}");
            let target = paths::resolve_entry(&p.root, &candidate)?;
            if target.symlink_metadata().is_err() {
                fsops::copy_recursive(&source, &target)?;
                return Ok(candidate);
            }
        }
        Err(CoreError::new(Code::Exists, "too many copies"))
    }

    pub fn search_project(
        &self,
        id: &str,
        query: &str,
        regex: bool,
        case_sensitive: bool,
        whole_word: bool,
    ) -> Result<SearchResult> {
        let p = self.project(id)?;
        search::search(&p.root, None, query, regex, case_sensitive, whole_word)
    }

    fn snapshots(&self, id: &str) -> Result<(Arc<Project>, snapshot::Snapshots)> {
        let p = self.project(id)?;
        let s = snapshot::Snapshots::new(&self.options.data_dir, &p.id);
        Ok((p, s))
    }

    pub fn snapshot_create(&self, id: &str, label: Option<String>) -> Result<Snapshot> {
        let (p, s) = self.snapshots(id)?;
        let _g = lock(&p.write_lock);
        s.create(&p.root, &self.generated(&p), label, SnapshotReason::Manual)
    }

    pub fn snapshot_list(&self, id: &str) -> Result<Vec<Snapshot>> {
        Ok(self.snapshots(id)?.1.list())
    }

    pub fn snapshot_read_file(&self, id: &str, snapshot: &str, path: &str) -> Result<String> {
        let bytes = self.snapshots(id)?.1.read(snapshot, path)?;
        Ok(fsops::decode(&bytes)?.0)
    }

    pub fn snapshot_files(&self, id: &str, snapshot: &str) -> Result<Vec<String>> {
        self.snapshots(id)?.1.files(snapshot)
    }

    pub fn snapshot_restore(&self, id: &str, snapshot: &str) -> Result<()> {
        let (p, s) = self.snapshots(id)?;
        let _g = lock(&p.write_lock);
        s.restore(&p.root, &self.generated(&p), snapshot)
    }

    /// The folder of an open project.
    pub fn project_root(&self, id: &str) -> Option<PathBuf> {
        lock(&self.projects).get(id).map(|p| p.root.clone())
    }

    /// Runs `body` while no save, rename, delete or restore can touch the
    /// project. `body` receives a function that snapshots it, and must not call
    /// other operations that modify the project.
    pub fn with_writes_locked<T>(
        &self,
        id: &str,
        body: impl FnOnce(&dyn Fn(&str) -> Result<Snapshot>) -> T,
    ) -> Result<T> {
        let (p, s) = self.snapshots(id)?;
        let _g = lock(&p.write_lock);
        let snapshot = |label: &str| {
            s.create(
                &p.root,
                &self.generated(&p),
                Some(label.to_string()),
                SnapshotReason::Auto,
            )
        };
        Ok(body(&snapshot))
    }

    pub fn recovery_save(
        &self,
        id: &str,
        path: &str,
        text: String,
        base: Option<Rev>,
    ) -> Result<()> {
        self.project(id)?;
        paths::check_relative(path)?;
        self.store.recovery_save(id, path, text, base)
    }

    pub fn recovery_list(&self, id: &str) -> Result<Vec<RecoveryEntry>> {
        let p = self.project(id)?;
        let mut list = self.store.recovery_list(&p.id);
        for entry in &mut list {
            entry.disk_rev = p.file(&entry.path, MAX_TEXT).ok().map(|b| fsops::hash(&b));
        }
        Ok(list)
    }

    pub fn recovery_discard(&self, id: &str, path: &str) -> Result<()> {
        self.project(id)?;
        self.store.recovery_discard(id, path)
    }

    /// `root_document` builds that file, this once, instead of the main document.
    /// The project's settings are neither read for it nor changed.
    pub fn build_run(&self, id: &str, root_document: Option<&str>) -> Result<BuildResult> {
        let p = self.project(id)?;
        if let Some(doc) = root_document {
            paths::check_relative(doc)?;
            let is_tex = doc.to_ascii_lowercase().ends_with(".tex");
            if !is_tex || !paths::resolve(&p.root, doc)?.is_file() {
                return Err(CoreError::not_found(format!(
                    "there is no document {doc:?}"
                )));
            }
        }
        let token = Arc::new(AtomicBool::new(false));
        std::mem::replace(&mut *lock(&p.cancel), token.clone()).store(true, Ordering::SeqCst);
        lock(&p.layout).store(true, Ordering::SeqCst);
        let _running = self.lock_for_build(&p);
        layout::discard(&p.root);
        let keep_dir = self.keep_dir(&p);
        let build_id = build::new_build_id();
        if token.load(Ordering::SeqCst) {
            let mut result = build::cancelled(build_id, &keep_dir);
            result.document = build::kept_document(&keep_dir);
            return Ok(result);
        }
        // A save replaces its file in two steps on Windows: wait while these
        // are read. None of it takes long enough to hold up typing.
        let (mut config, sources, own) = {
            let _writes = lock(&p.write_lock);
            let config = config::load(&p.root);
            let sources = layout::source_revs(&p.root, &config);
            (config, sources, self.ownership(&p.root))
        };
        // Asking for the main document by name is an ordinary build.
        let other = root_document.filter(|doc| config.root_document.as_deref() != Some(*doc));
        if let Some(doc) = other {
            config.root_document = Some(doc.to_string());
        }
        let output = |chunk: &str| {
            self.sink.emit(CoreEvent::BuildOutput {
                project_id: p.id.clone(),
                build_id: build_id.clone(),
                chunk: chunk.to_string(),
            })
        };
        let mut result = build::run(&build::BuildRequest {
            root: &p.root,
            config: &config,
            trusted: self.store.is_trusted(&p.root.to_string_lossy()),
            own,
            keep_dir: &keep_dir,
            build_id: build_id.clone(),
            cancel: &token,
            on_output: &output,
        })?;
        if result.status == BuildStatus::Success {
            build::keep_document(&keep_dir, other)?;
            match other {
                // Layout editing works on the main document only: nothing of another is kept.
                Some(_) => layout::forget(&keep_dir),
                None => layout::keep(&p.root, &config, &keep_dir, sources),
            }
        }
        result.document = build::kept_document(&keep_dir);
        Ok(result)
    }

    /// A one-page PDF of `snippet`, a picture written in the source, set after
    /// the preamble of the main document (or of `document`). `slot` names where
    /// it is shown: a newer request for the same place stops the older one.
    pub fn render_snippet(
        &self,
        id: &str,
        snippet: &str,
        document: Option<&str>,
        slot: &str,
    ) -> Result<Binary> {
        let p = self.project(id)?;
        if snippet.len() > preview::MAX_SNIPPET {
            return Err(CoreError::invalid_input("the snippet is too large"));
        }
        if let Some(doc) = document {
            paths::check_relative(doc)?;
        }
        let token = self.previews.request(&format!("{}:{slot}", p.id));
        let source = {
            let _writes = lock(&p.write_lock);
            let mut config = config::load(&p.root);
            config.timeout_secs = preview::timeout(config.timeout_secs);
            let named = document.map(str::to_owned).or(config.root_document.clone());
            let document = named
                .filter(|d| paths::resolve(&p.root, d).is_ok_and(|f| f.is_file()))
                .or_else(|| rootdoc::candidates(&p.root, None).into_iter().next())
                .ok_or_else(|| CoreError::invalid_input("no root document"))?;
            config.root_document = Some(document.clone());
            let path = paths::resolve(&p.root, &document)?;
            let engine = rootdoc::program_of(&path).unwrap_or(config.engine);
            let text = fsops::decode(&p.file(&document, MAX_TEXT)?)?.0;
            preview::Source {
                preamble: preview::preamble(&text).to_string(),
                engine,
                document,
                config,
            }
        };
        let trusted = self.store.is_trusted(&p.root.to_string_lossy());
        let key = preview::key(&p.id, &source, trusted, snippet);
        let cache = preview::cache_dir(&self.options.data_dir);
        if let Some(pdf) = preview::cached(&cache, &p.root, &key) {
            return Ok(binary(&pdf));
        }
        let _one = lock(&self.previews.run);
        // held while TeX works, so that no build or ownership check sees its
        // folder; a build that wants it stops the render first
        let _idle = loop {
            if token.load(Ordering::SeqCst) || self.stopping.load(Ordering::SeqCst) {
                return Err(CoreError::new(Code::Cancelled, "cancelled"));
            }
            if p.builds_waiting.load(Ordering::SeqCst) == 0 {
                let idle = lock(&p.build_lock);
                if p.builds_waiting.load(Ordering::SeqCst) == 0 {
                    break idle;
                }
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        if token.load(Ordering::SeqCst) {
            return Err(CoreError::new(Code::Cancelled, "cancelled"));
        }
        // what a crash left there would count against ownership
        preview::discard(&p.root);
        let state = preview::project_state(&p.root, &source.document);
        if let Some(error) = self.previews.failure(&key, &state) {
            return Err(error);
        }
        let own = {
            let _writes = lock(&p.write_lock);
            self.ownership(&p.root)
        };
        let keep_dir = self.keep_dir(&p);
        let result = preview::render(
            &build::BuildRequest {
                root: &p.root,
                config: &source.config,
                trusted,
                own,
                keep_dir: &keep_dir,
                build_id: build::new_build_id(),
                cancel: &token,
                on_output: &|_| {},
            },
            &source,
            snippet,
            &cache,
            &key,
        );
        match result {
            Ok(pdf) => Ok(binary(&pdf)),
            Err(error) => {
                if error.code == Code::InvalidInput {
                    self.previews.failed(key, state, error.clone());
                }
                Err(error)
            }
        }
    }

    /// The build lock, taken ahead of previews and with any of them stopped.
    fn lock_for_build<'a>(&self, p: &'a Project) -> MutexGuard<'a, ()> {
        p.builds_waiting.fetch_add(1, Ordering::SeqCst);
        self.previews.cancel_all();
        let running = lock(&p.build_lock);
        p.builds_waiting.fetch_sub(1, Ordering::SeqCst);
        preview::discard(&p.root);
        running
    }

    /// Where the figures of the last build are; compiles once more for it.
    pub fn layout_map(&self, id: &str) -> Result<layout::LayoutMap> {
        let p = self.project(id)?;
        let token = Arc::new(AtomicBool::new(false));
        std::mem::replace(&mut *lock(&p.layout), token.clone()).store(true, Ordering::SeqCst);
        let _running = self.lock_for_build(&p);
        layout::discard(&p.root);
        let config = config::load(&p.root);
        layout::map(&build::BuildRequest {
            root: &p.root,
            config: &config,
            trusted: self.store.is_trusted(&p.root.to_string_lossy()),
            own: self.ownership(&p.root),
            keep_dir: &self.keep_dir(&p),
            build_id: build::new_build_id(),
            cancel: &token,
            on_output: &|_| {},
        })
    }

    pub fn build_cancel(&self, id: &str) -> Result<()> {
        let p = self.project(id)?;
        lock(&p.cancel).store(true, Ordering::SeqCst);
        lock(&p.layout).store(true, Ordering::SeqCst);
        Ok(())
    }

    /// An edit on top of what Litcius wrote, or a new file, is Litcius' own.
    fn note_written(&self, p: &Project, path: &str, base: Option<&str>, rev: &str) -> Result<()> {
        if !self.store.is_created_here(&p.root) {
            return Ok(());
        }
        if base.is_some_and(|base| !origin::knows(&self.store.written(&p.id), base)) {
            return Ok(());
        }
        self.store.add_written(&p.id, path, rev.to_string())
    }

    /// Whether an untrusted project may still run what cannot be confined:
    /// only one started here that holds nothing from elsewhere.
    fn ownership(&self, root: &Path) -> Ownership {
        if !self.store.is_created_here(root) {
            return Ownership::Elsewhere;
        }
        let written = self.store.written(&project_id(&root.to_string_lossy()));
        let foreign = origin::foreign(root, &written, 5);
        if foreign.is_empty() {
            Ownership::Own
        } else {
            Ownership::Changed(foreign)
        }
    }

    /// Compiles a small self-contained document, for exporting a plot or a
    /// diagram. It sees nothing of the project and never gets trusted rights.
    pub fn build_standalone(&self, id: &str, source: &str, name: &str) -> Result<Standalone> {
        let p = self.project(id)?;
        if source.len() > MAX_STANDALONE {
            return Err(CoreError::invalid_input("the document is too large"));
        }
        if name.is_empty() || name.chars().count() > 128 {
            return Err(CoreError::invalid_input("a short name is required"));
        }
        let _one = lock(&self.standalone);
        // files of a layout pass or preview would count against ownership: stop
        // it and wait
        if layout::leftovers(&p.root) || preview::leftovers(&p.root) {
            lock(&p.layout).store(true, Ordering::SeqCst);
            let _idle = self.lock_for_build(&p);
            layout::discard(&p.root);
        }
        let work = self
            .options
            .data_dir
            .join("standalone")
            .join(fsops::unique_id());
        // Trust in the project carries over, though the build itself is untrusted.
        let own = if self.store.is_trusted(&p.root.to_string_lossy()) {
            Ownership::Own
        } else {
            self.ownership(&p.root)
        };
        let result = self.compile_alone(&p.root, &work, source, own);
        let _ = std::fs::remove_dir_all(&work);
        result
    }

    fn compile_alone(
        &self,
        project: &Path,
        work: &Path,
        source: &str,
        own: Ownership,
    ) -> Result<Standalone> {
        std::fs::create_dir_all(work.join("source"))?;
        let root = dunce::canonicalize(work.join("source"))?;
        // A fixed file name: nothing from the caller reaches a command line.
        std::fs::write(root.join("figure.tex"), source)?;
        let theirs = config::load(project);
        let config = BuildConfig {
            engine: match theirs.engine {
                Engine::Xelatex => Engine::Xelatex,
                _ => Engine::Pdflatex,
            },
            root_document: Some("figure.tex".into()),
            timeout_secs: theirs.timeout_secs.min(120),
            ..BuildConfig::default()
        };
        let keep_dir = work.join("output");
        let result = build::run(&build::BuildRequest {
            root: &root,
            config: &config,
            trusted: false,
            own,
            keep_dir: &keep_dir,
            build_id: build::new_build_id(),
            cancel: &self.stopping,
            on_output: &|_| {},
        })?;
        if result.status != BuildStatus::Success {
            let code = if result.status == BuildStatus::Cancelled {
                Code::Cancelled
            } else {
                Code::InvalidInput
            };
            return Err(
                CoreError::new(code, "The document did not compile").with_detail(
                    serde_json::json!({ "log": result.log, "diagnostics": result.diagnostics }),
                ),
            );
        }
        let pdf = retry::read(build::kept_pdf(&keep_dir))?;
        Ok(Standalone {
            base64: base64::engine::general_purpose::STANDARD.encode(pdf),
            log: result.log,
        })
    }

    /// Kills every running compiler; call before the application exits.
    pub fn shutdown(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        self.previews.cancel_all();
        drop(lock(&self.previews.run));
        drop(lock(&self.standalone));
        let projects: Vec<_> = lock(&self.projects).values().cloned().collect();
        for p in projects {
            lock(&p.cancel).store(true, Ordering::SeqCst);
            // Wait until the running build has killed its process tree.
            drop(lock(&p.build_lock));
        }
    }

    fn last_pdf(&self, id: &str) -> Result<Vec<u8>> {
        let p = self.project(id)?;
        std::fs::read(build::kept_pdf(&self.keep_dir(&p)))
            .map_err(|_| CoreError::not_found("no successful build yet"))
    }

    pub fn build_read_pdf(&self, id: &str) -> Result<KeptPdf> {
        let p = self.project(id)?;
        let pdf = binary(&self.last_pdf(id)?);
        let document = build::kept_document(&self.keep_dir(&p));
        Ok(KeptPdf { pdf, document })
    }

    /// The `.aux` files of the main document's last run, which hold the numbers
    /// TeX gave to labels and citations. Empty when there was none.
    pub fn build_read_aux(&self, id: &str) -> Result<AuxText> {
        let p = self.project(id)?;
        let config = config::load(&p.root);
        let document = build::kept_document(&self.keep_dir(&p))
            .or(config.root_document.clone())
            .or_else(|| rootdoc::candidates(&p.root, None).into_iter().next());
        let stem = document.as_deref().and_then(|d| Path::new(d).file_stem());
        let mut text = String::new();
        let mut names: Vec<String> = stem
            .map(|s| format!("{}.aux", s.to_string_lossy()))
            .into_iter()
            .collect();
        let mut read = 0;
        // `\include` writes further files and names them with `\@input`
        while let Some(name) = names.get(read).cloned() {
            read += 1;
            let Ok(path) = paths::resolve(&p.root, &format!("{}/{name}", config.build_dir)) else {
                continue;
            };
            let small = std::fs::metadata(&path).is_ok_and(|m| m.len() <= 4 << 20);
            let Some(bytes) = small.then(|| std::fs::read(&path).ok()).flatten() else {
                continue;
            };
            for line in String::from_utf8_lossy(&bytes).lines() {
                let included = line
                    .strip_prefix("\\@input{")
                    .and_then(|r| r.strip_suffix('}'));
                if let Some(next) = included {
                    if names.len() < 200 && !names.iter().any(|n| n == next) {
                        names.push(next.to_string());
                    }
                } else if text.len() < 4 << 20 {
                    text.push_str(line);
                    text.push('\n');
                }
            }
        }
        Ok(AuxText { text })
    }

    /// Remembers the folder of a TeX installation the automatic search misses,
    /// or forgets it, and looks again.
    pub fn toolchain_choose(&self, dir: Option<&str>) -> Result<Toolchain> {
        let found = match dir {
            None => None,
            Some(dir) => {
                let chosen = absolute(dir)?;
                let found = toolchain::engine_dir(&chosen).ok_or_else(|| {
                    CoreError::not_found("no TeX program (pdflatex, xelatex, lualatex or tectonic) is in that folder")
                })?;
                // programs from inside a project would run without its trust
                let real = dunce::canonicalize(&found)?;
                let projects = self.store.recent();
                if projects.iter().any(|r| real.starts_with(&r.root)) {
                    return Err(CoreError::invalid_input(
                        "a folder inside a project cannot be the TeX folder",
                    ));
                }
                Some(found)
            }
        };
        self.store.set_tex_dir(found.as_deref())?;
        toolchain::choose(found);
        Ok(toolchain::detect())
    }

    pub fn build_export_pdf(&self, id: &str, dest: &str) -> Result<()> {
        fsops::atomic_write(&absolute(dest)?, &self.last_pdf(id)?)
    }

    /// Writes the text of a problem report to the file the user chose.
    pub fn report_save(&self, dest: &str, text: &str) -> Result<()> {
        let dest = absolute(dest)?;
        if !dest
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("txt"))
            || text.len() > 1_000_000
        {
            return Err(CoreError::invalid_input(
                "a report is a .txt file of at most 1 MB",
            ));
        }
        fsops::atomic_write(&dest, text.as_bytes())
    }

    pub fn build_clean(&self, id: &str) -> Result<()> {
        let p = self.project(id)?;
        lock(&p.cancel).store(true, Ordering::SeqCst);
        lock(&p.layout).store(true, Ordering::SeqCst);
        let _running = lock(&p.build_lock);
        let keep_dir = self.keep_dir(&p);
        build::clean(&p.root, &config::load(&p.root), &self.generated(&p))?;
        match std::fs::remove_dir_all(keep_dir) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }

    fn synctex(&self, p: &Project) -> Result<synctex::SyncTex> {
        synctex::SyncTex::load(&build::kept_synctex(&self.keep_dir(p)))
    }

    pub fn synctex_forward(&self, id: &str, path: &str, line: u32) -> Result<Vec<PdfRect>> {
        let p = self.project(id)?;
        paths::check_relative(path)?;
        Ok(self.synctex(&p)?.forward(&p.root, path, line))
    }

    /// For each span of source lines of `path`, the typeset lines that are its own.
    pub fn layout_lines(
        &self,
        id: &str,
        path: &str,
        spans: &[(u32, u32)],
    ) -> Result<Vec<Vec<PdfRect>>> {
        let p = self.project(id)?;
        paths::check_relative(path)?;
        let synctex = self.synctex(&p)?;
        let spans = spans.iter().take(2000);
        Ok(spans
            .map(|&(a, b)| synctex.lines(&p.root, path, a, b))
            .collect())
    }

    pub fn synctex_inverse(
        &self,
        id: &str,
        page: u32,
        x: f64,
        y: f64,
    ) -> Result<Option<SourcePos>> {
        let p = self.project(id)?;
        Ok(self.synctex(&p)?.inverse(&p.root, page, x, y))
    }
}

fn project_id(root: &str) -> String {
    fsops::hash(root.as_bytes())[..16].to_string()
}

fn project_name(root: &Path) -> String {
    root.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "project".into())
}

/// Moves what was unpacked into place and returns the folder it is now in:
/// `into` itself when `alone` and nothing there is in the way, else a new
/// folder beside `staging` named after the ZIP.
fn place(staging: &Path, into: &Path, alone: bool, zip: &str) -> Result<PathBuf> {
    let taken = |path: &Path| path.symlink_metadata().is_ok();
    if alone {
        let names = std::fs::read_dir(staging)?
            .map(|e| e.map(|e| e.file_name()))
            .collect::<std::io::Result<Vec<_>>>()?;
        // A clash (say, a .gitignore) sends everything to its own folder.
        if !names.iter().any(|name| taken(&into.join(name))) {
            for (done, name) in names.iter().enumerate() {
                if let Err(e) = retry::rename(staging.join(name), into.join(name)) {
                    for moved in &names[..done] {
                        let _ = retry::rename(into.join(moved), staging.join(moved));
                    }
                    return Err(e.into());
                }
            }
            return Ok(into.to_path_buf());
        }
    }
    let name = zip.rsplit('/').next().unwrap_or(zip);
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    let stem = stem.trim_end_matches(['.', ' ']);
    let stem = if paths::check_name(stem).is_ok() {
        stem
    } else {
        "archive"
    };
    let mut folder = into.join(stem);
    let mut number = 1;
    while taken(&folder) {
        number += 1;
        folder = into.join(format!("{stem}-{number}"));
    }
    retry::rename(staging, &folder)?;
    Ok(folder)
}
