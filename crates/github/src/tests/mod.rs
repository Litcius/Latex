//! End-to-end tests against local fakes. Nothing leaves this computer.

mod account;
mod connect;
mod merge;
mod schedule;
mod security;
mod server;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use git2::{Oid, Repository, RepositoryInitOptions};
use tempfile::TempDir;

use crate::api::Endpoints;
use crate::scheduler::Timing;
use crate::*;
pub use server::{Server, TOKEN};

/// Replaces the developer's own Git configuration. The global rules would
/// divert every test remote unless the transport neutralises them.
pub fn isolate() {
    static HOME: std::sync::OnceLock<TempDir> = std::sync::OnceLock::new();
    HOME.get_or_init(|| {
        use git2::ConfigLevel::{Global, System, XDG};
        let home = TempDir::new().unwrap();
        fs::write(
            home.path().join(".gitconfig"),
            "[url \"ssh://git@trap.invalid/\"]\n\tinsteadOf = file://\n\tinsteadOf = http://\n",
        )
        .unwrap();
        for (level, dir) in [
            (Global, home.path()),
            (System, Path::new("/nonexistent-litcius")),
            (XDG, Path::new("/nonexistent-litcius")),
        ] {
            // SAFETY: inside `OnceLock`, before any test touches libgit2 configuration.
            unsafe { git2::opts::set_search_path(level, dir).unwrap() };
        }
        home
    });
}

pub fn init_bare(dir: &Path) {
    let mut options = RepositoryInitOptions::new();
    options.bare(true).initial_head("main").unwrap();
    Repository::init_opts(dir, &options).unwrap();
}

#[derive(Default)]
pub struct MemoryStore {
    token: Mutex<Option<Token>>,
    broken: AtomicBool,
}

struct Store(Arc<MemoryStore>);

impl TokenStore for Store {
    fn load(&self) -> std::result::Result<Option<Token>, String> {
        Ok(lock(&self.0.token).clone())
    }
    fn save(&self, token: &Token) -> std::result::Result<(), String> {
        if self.0.broken.load(Ordering::SeqCst) {
            return Err("no credential store".into());
        }
        *lock(&self.0.token) = Some(token.clone());
        Ok(())
    }
    fn delete(&self) -> std::result::Result<(), String> {
        *lock(&self.0.token) = None;
        Ok(())
    }
}

type Hook = Box<dyn FnMut() -> std::result::Result<(), String> + Send>;

#[derive(Default)]
pub struct Recorder {
    pub events: Mutex<Vec<SyncStatus>>,
    pub snapshots: Mutex<u32>,
    pub changed: Mutex<Vec<String>>,
    pub on_snapshot: Mutex<Option<Hook>>,
}

struct Roots(PathBuf);

impl ProjectRoots for Roots {
    fn project_root(&self, id: &str) -> Option<PathBuf> {
        let dir = self.0.join(id);
        dir.is_dir().then_some(dir)
    }
}

impl MergeGuard for Recorder {
    fn guard_merge(
        &self,
        _: &str,
        _: &Path,
        merge: &mut dyn FnMut(&mut TakeSnapshot<'_>),
    ) -> std::result::Result<(), String> {
        merge(&mut || {
            *lock(&self.snapshots) += 1;
            match lock(&self.on_snapshot).as_mut() {
                Some(hook) => hook(),
                None => Ok(()),
            }
        });
        Ok(())
    }
    fn files_changed(&self, _: &str, paths: &[String]) {
        lock(&self.changed).extend_from_slice(paths);
    }
}

impl SyncEvents for Recorder {
    fn sync_changed(&self, status: &SyncStatus) {
        lock(&self.events).push(status.clone());
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum Transport {
    File,
    Http,
}

pub struct Env {
    pub dir: TempDir,
    pub server: Server,
    pub recorder: Arc<Recorder>,
    pub store: Arc<MemoryStore>,
    pub transport: Transport,
    pub sync: GithubSync,
}

fn timing() -> Timing {
    Timing {
        second: Duration::from_millis(40),
        backoff_base: Duration::from_millis(60),
        backoff_max: Duration::from_millis(200),
        max_file: 4096,
    }
}

fn service(
    dir: &Path,
    server: &Server,
    recorder: &Arc<Recorder>,
    store: &Arc<MemoryStore>,
    transport: Transport,
) -> GithubSync {
    let git = match transport {
        Transport::File => {
            let remotes = dir.join("remotes").to_string_lossy().replace('\\', "/");
            format!("file:///{}", remotes.trim_start_matches('/'))
        }
        Transport::Http => format!("{}/git", server.url),
    };
    GithubSync::for_testing(
        Options {
            state_dir: dir.join("state"),
            projects: Arc::new(Roots(dir.join("projects"))),
            guard: recorder.clone(),
            events: recorder.clone(),
            tokens: Box::new(Store(store.clone())),
            client_id: Some("client".into()),
        },
        Endpoints {
            api: server.url.clone(),
            web: server.url.clone(),
            git,
        },
        timing(),
    )
}

/// The id of the project most tests use.
pub const P: &str = "paper";

impl Env {
    pub fn new(transport: Transport) -> Self {
        isolate();
        let dir = TempDir::new().unwrap();
        // Without the `\\?\` prefix, which neither libgit2 nor Git accepts.
        let root = crate::repo::canonical(dir.path()).unwrap();
        fs::create_dir_all(root.join("projects").join(P)).unwrap();
        fs::create_dir_all(root.join("remotes/alice")).unwrap();
        let server = Server::start(root.join("remotes"));
        let recorder = Arc::new(Recorder::default());
        let store = Arc::new(MemoryStore::default());
        let sync = service(&root, &server, &recorder, &store, transport);
        Self {
            dir,
            server,
            recorder,
            store,
            transport,
            sync,
        }
    }

    /// A signed-in, connected project containing `main.tex`.
    pub fn connected() -> Self {
        let env = Self::new(Transport::File);
        env.connect();
        env
    }

    pub fn connect(&self) {
        self.sync.set_token(TOKEN).unwrap();
        self.write("main.tex", "one\ntwo\nthree\n");
        let status = self.sync.connect(P, "paper", true).unwrap();
        assert_eq!(status.state, SyncState::Idle, "{status:?}");
    }

    pub fn restart(&mut self) {
        self.sync.shutdown(Duration::from_secs(5));
        let root = self.path("");
        self.sync = service(
            &root,
            &self.server,
            &self.recorder,
            &self.store,
            self.transport,
        );
    }

    pub fn path(&self, rel: &str) -> PathBuf {
        crate::repo::canonical(self.dir.path()).unwrap().join(rel)
    }

    pub fn root(&self) -> PathBuf {
        self.path("projects").join(P)
    }

    pub fn write(&self, rel: &str, content: &str) {
        let path = self.root().join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    pub fn read(&self, rel: &str) -> String {
        fs::read_to_string(self.root().join(rel)).unwrap()
    }

    pub fn bare_path(&self) -> PathBuf {
        self.path("remotes/alice/paper.git")
    }

    pub fn bare(&self) -> Repository {
        Repository::open_bare(self.bare_path()).unwrap()
    }

    pub fn remote_head(&self) -> Oid {
        self.bare().refname_to_id("refs/heads/main").unwrap()
    }

    pub fn remote_message(&self) -> String {
        let bare = self.bare();
        let commit = bare.find_commit(self.remote_head()).unwrap();
        commit.message().unwrap().to_owned()
    }

    pub fn remote_file(&self, path: &str) -> Option<Vec<u8>> {
        let bare = self.bare();
        let tree = bare
            .find_commit(self.remote_head())
            .unwrap()
            .tree()
            .unwrap();
        let entry = tree.get_path(Path::new(path)).ok()?;
        let content = bare.find_blob(entry.id()).unwrap().content().to_vec();
        Some(content)
    }

    pub fn remote_commits(&self) -> usize {
        let bare = self.bare();
        let mut walk = bare.revwalk().unwrap();
        walk.push(self.remote_head()).unwrap();
        walk.count()
    }

    /// Another computer pushes a commit; `None` deletes the file.
    pub fn push_elsewhere(&self, files: &[(&str, Option<&str>)]) {
        push_to(&self.bare_path(), files);
    }

    pub fn status(&self) -> SyncStatus {
        self.sync.status(P).unwrap()
    }

    pub fn now(&self) -> SyncStatus {
        self.sync.sync_now(P).unwrap()
    }

    pub fn config(&self, quiet_secs: u32, max_wait_secs: u32) {
        let config = SyncConfig {
            auto: true,
            quiet_secs,
            max_wait_secs,
        };
        self.sync.set_config(P, config).unwrap();
    }
}

impl Drop for Env {
    fn drop(&mut self) {
        self.sync.shutdown(Duration::from_secs(5));
    }
}

/// Commits on top of the bare repository's `main`, as another computer would.
pub fn push_to(bare: &Path, files: &[(&str, Option<&str>)]) {
    let repo = Repository::open_bare(bare).unwrap();
    let parent = repo
        .find_commit(repo.refname_to_id("refs/heads/main").unwrap())
        .unwrap();
    let mut index = git2::Index::new().unwrap();
    index.read_tree(&parent.tree().unwrap()).unwrap();
    for (path, content) in files {
        match content {
            Some(text) => {
                let mut entry = index.get_path(Path::new("main.tex"), 0).unwrap();
                entry.id = repo.blob(text.as_bytes()).unwrap();
                entry.path = path.as_bytes().to_vec();
                index.add(&entry).unwrap();
            }
            None => index.remove_path(Path::new(path)).unwrap(),
        }
    }
    let tree = repo.find_tree(index.write_tree_to(&repo).unwrap()).unwrap();
    let who = git2::Signature::now("Bob", "bob@example.org").unwrap();
    repo.commit(
        Some("refs/heads/main"),
        &who,
        &who,
        "From elsewhere",
        &tree,
        &[&parent],
    )
    .unwrap();
}

pub fn eventually(what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !done() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(15));
    }
}
