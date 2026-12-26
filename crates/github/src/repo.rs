//! Operations on the project's own repository.
//!
//! The project is untrusted: nothing here reads a remote URL through Git's
//! rewriting rules, runs a filter or a hook, or follows a link out of the root.
//! Files are read and written as raw bytes, so line endings never change.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::time::Duration;

use git2::{
    ConfigLevel, Index, IndexEntry, IndexTime, ObjectType, Oid, Repository, RepositoryInitOptions,
    RepositoryOpenFlags, RepositoryState, Signature, Tree, TreeWalkMode, TreeWalkResult,
};

use crate::error::{ErrorCode, Result, SyncError};

/// The same prefix as the core's temporary files.
const TEMP_PREFIX: &str = ".litcius-tmp-";
const LINK: u32 = 0o120_000;
const GITLINK: u32 = 0o160_000;
const FILE: u32 = 0o100_644;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Entry {
    pub id: Oid,
    pub mode: u32,
}

pub(crate) type Files = BTreeMap<Vec<u8>, Entry>;

/// `canonicalize` without the Windows `\\?\` prefix, which libgit2 mishandles.
pub(crate) fn canonical(path: &Path) -> std::io::Result<PathBuf> {
    let full = path.canonicalize()?;
    if cfg!(windows) {
        if let Some(rest) = full.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
            if rest.as_bytes().get(1) == Some(&b':') {
                return Ok(PathBuf::from(rest));
            }
        }
    }
    Ok(full)
}

fn unsupported(why: &str) -> SyncError {
    SyncError::invalid(format!("This Git repository cannot be synced: {why}"))
}

/// Opens the repository whose `.git` directory is directly inside `root`.
pub(crate) fn open(root: &Path) -> Result<Option<Repository>> {
    let git = root.join(".git");
    let Ok(meta) = fs::symlink_metadata(&git) else {
        return Ok(None);
    };
    // A `.git` file or link could point at another repository on this computer
    // and publish its history.
    if !meta.is_dir() {
        return Err(unsupported(".git is not a plain directory"));
    }
    for name in [
        "commondir",
        "objects/info/alternates",
        "objects/info/http-alternates",
    ] {
        if fs::symlink_metadata(git.join(name)).is_ok() {
            return Err(unsupported("it borrows data from another repository"));
        }
    }
    for name in [
        "HEAD",
        "config",
        "objects",
        "objects/pack",
        "refs",
        "refs/heads",
        "index",
    ] {
        if fs::symlink_metadata(git.join(name)).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err(unsupported("it contains symbolic links"));
        }
    }
    let repo = Repository::open_ext(root, RepositoryOpenFlags::NO_SEARCH, [] as [&Path; 0])?;
    let workdir = repo.workdir().and_then(|w| canonical(w).ok());
    if repo.is_bare() || workdir.as_deref() != Some(root) {
        return Err(unsupported(
            "its working directory is not the project folder",
        ));
    }
    Ok(Some(repo))
}

/// Opens the project repository, creating it when there is none.
pub(crate) fn open_or_init(root: &Path) -> Result<Repository> {
    if let Some(repo) = open(root)? {
        return Ok(repo);
    }
    // A repository further up must stay untouched. Refuse when it tracks this
    // folder; an unrelated one (for example a dotfiles repository) is fine.
    if let Some(parent) = root.parent() {
        if let Ok(outer) = Repository::discover(parent) {
            if let Some(prefix) = outer
                .workdir()
                .and_then(|w| canonical(w).ok())
                .and_then(|w| root.strip_prefix(w).ok().map(Path::to_path_buf))
            {
                let tracked = outer.index()?.iter().any(|e| {
                    Path::new(String::from_utf8_lossy(&e.path).as_ref()).starts_with(&prefix)
                });
                if tracked {
                    return Err(SyncError::invalid(
                        "This folder is part of a larger Git repository, so Litcius will not create one inside it",
                    ));
                }
            }
        }
    }
    let mut options = RepositoryInitOptions::new();
    options.external_template(false).initial_head("main")?;
    Repository::init_opts(root, &options)?;
    open(root)?.ok_or_else(|| SyncError::io("Could not create the Git repository"))
}

/// The branch HEAD points at.
pub(crate) fn branch(repo: &Repository) -> Result<String> {
    if repo.state() != RepositoryState::Clean || repo.index()?.has_conflicts() {
        return Err(unsupported("finish the merge or rebase in progress first"));
    }
    let head = repo.find_reference("HEAD")?;
    head.symbolic_target()?
        .and_then(|t| t.strip_prefix("refs/heads/"))
        .map(str::to_owned)
        .ok_or_else(|| unsupported("HEAD is detached; check out a branch first"))
}

pub(crate) fn head(repo: &Repository) -> Option<Oid> {
    repo.head().ok()?.peel_to_commit().ok().map(|c| c.id())
}

/// `remote.origin.url` and `pushurl` exactly as written in the project, without
/// `insteadOf` rewriting. They are only compared, never used to connect.
pub(crate) fn origin_urls(repo: &Repository) -> Result<Vec<String>> {
    let local = repo.config()?.open_level(ConfigLevel::Local)?;
    let mut urls = Vec::new();
    for key in ["remote.origin.url", "remote.origin.pushurl"] {
        if let Ok(value) = local.get_string(key) {
            urls.push(value);
        }
    }
    Ok(urls)
}

pub(crate) fn flatten(tree: &Tree<'_>) -> Result<Files> {
    let mut files = Files::new();
    tree.walk(TreeWalkMode::PreOrder, |dir, entry| {
        if entry.kind() != Some(ObjectType::Tree) {
            let mut path = dir.as_bytes().to_vec();
            path.extend_from_slice(entry.name_bytes());
            files.insert(
                path,
                Entry {
                    id: entry.id(),
                    mode: entry.filemode().unsigned_abs(),
                },
            );
        }
        TreeWalkResult::Ok
    })?;
    Ok(files)
}

pub(crate) fn files_at(repo: &Repository, commit: Option<Oid>) -> Result<Files> {
    match commit {
        Some(id) => flatten(&repo.find_commit(id)?.tree()?),
        None => Ok(Files::new()),
    }
}

fn index_entry(path: &[u8], entry: Entry) -> IndexEntry {
    IndexEntry {
        ctime: IndexTime::new(0, 0),
        mtime: IndexTime::new(0, 0),
        dev: 0,
        ino: 0,
        mode: entry.mode,
        uid: 0,
        gid: 0,
        file_size: 0,
        id: entry.id,
        flags: 0,
        flags_extended: 0,
        path: path.to_vec(),
    }
}

/// Puts `entry` (or nothing) at `path` in a merge result, dropping its conflict.
pub(crate) fn resolve_in(index: &mut Index, path: &str, entry: Option<Entry>) -> Result<()> {
    for stage in 0..4 {
        // Missing stages are fine.
        let _ = index.remove(Path::new(path), stage);
    }
    if let Some(entry) = entry {
        index.add(&index_entry(path.as_bytes(), entry))?;
    }
    Ok(())
}

fn write_tree(repo: &Repository, files: &Files) -> Result<Oid> {
    let mut index = Index::new()?;
    for (path, entry) in files {
        index.add(&index_entry(path, *entry))?;
    }
    Ok(index.write_tree_to(repo)?)
}

#[cfg(unix)]
fn os_bytes(s: &std::ffi::OsStr) -> Option<Vec<u8>> {
    use std::os::unix::ffi::OsStrExt as _;
    Some(s.as_bytes().to_vec())
}

#[cfg(not(unix))]
fn os_bytes(s: &std::ffi::OsStr) -> Option<Vec<u8>> {
    s.to_str().map(|s| s.as_bytes().to_vec())
}

#[cfg(unix)]
fn file_mode(meta: &fs::Metadata, _previous: Option<Entry>) -> u32 {
    use std::os::unix::fs::PermissionsExt as _;
    if meta.permissions().mode() & 0o100 != 0 {
        0o100_755
    } else {
        FILE
    }
}

#[cfg(not(unix))]
fn file_mode(_meta: &fs::Metadata, previous: Option<Entry>) -> u32 {
    previous.map_or(FILE, |e| e.mode)
}

/// Editors and compilers remove temporary files at any time.
fn existing<T>(result: std::io::Result<T>) -> Result<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

struct Scan<'a> {
    repo: &'a Repository,
    old: &'a Files,
    max_file: u64,
    new: Files,
    skipped: Vec<String>,
}

impl Scan<'_> {
    fn dir(&mut self, dir: &Path, prefix: &[u8]) -> Result<()> {
        for item in fs::read_dir(dir)? {
            let item = item?;
            let name = item.file_name();
            if name.eq_ignore_ascii_case(".git") || name.to_string_lossy().starts_with(TEMP_PREFIX)
            {
                continue;
            }
            let Some(name_bytes) = os_bytes(&name) else {
                self.skipped.push(name.to_string_lossy().into_owned());
                continue;
            };
            let mut rel = prefix.to_vec();
            rel.extend_from_slice(&name_bytes);
            let path = item.path();
            let Some(meta) = existing(fs::symlink_metadata(&path))? else {
                continue;
            };
            let relative = PathBuf::from(String::from_utf8_lossy(&rel).into_owned());
            let previous = self.old.get(&rel).copied();
            if meta.is_dir() {
                rel.push(b'/');
                let tracked = self
                    .old
                    .range(rel.clone()..)
                    .next()
                    .is_some_and(|(k, _)| k.starts_with(&rel));
                // A nested repository or submodule is left as it is.
                if fs::symlink_metadata(path.join(".git")).is_ok() {
                    if let Some(e) = previous.filter(|e| e.mode == GITLINK) {
                        self.new.insert(rel[..rel.len() - 1].to_vec(), e);
                    }
                    continue;
                }
                let mut as_dir = relative.into_os_string();
                as_dir.push("/");
                if tracked || !self.repo.is_path_ignored(Path::new(&as_dir))? {
                    self.dir(&path, &rel)?;
                }
                continue;
            }
            if previous.is_none() && self.repo.is_path_ignored(&relative)? {
                continue;
            }
            let (bytes, mode) = if meta.file_type().is_symlink() {
                // The link itself is stored; its target is never opened.
                let target = fs::read_link(&path)?;
                let target = os_bytes(target.as_os_str()).unwrap_or_default();
                (target, LINK)
            } else if meta.is_file() {
                if meta.len() > self.max_file {
                    self.skipped.push(relative.to_string_lossy().into_owned());
                    if let Some(e) = previous {
                        self.new.insert(rel, e);
                    }
                    continue;
                }
                let mode = match previous {
                    // Checked out as a plain file where links are unsupported.
                    Some(e) if cfg!(windows) && e.mode == LINK => LINK,
                    _ => file_mode(&meta, previous),
                };
                let Some(bytes) = existing(litcius_core::retry::read(&path))? else {
                    continue;
                };
                (bytes, mode)
            } else {
                continue;
            };
            let id = self.repo.blob(&bytes)?;
            self.new.insert(rel, Entry { id, mode });
        }
        Ok(())
    }
}

pub(crate) struct Committed {
    pub head: Option<Oid>,
    pub skipped: Vec<String>,
}

const SETTLE: Duration = Duration::from_millis(200);
const SETTLE_TRIES: u32 = 5;

/// Commits the working files as they are on disk. No empty commits.
pub(crate) fn commit_worktree(
    repo: &Repository,
    root: &Path,
    author: (&str, &str),
    max_file: u64,
) -> Result<Committed> {
    let parent = head(repo);
    let old = files_at(repo, parent)?;
    let scan = || -> Result<(Files, Vec<String>)> {
        let mut scan = Scan {
            repo,
            old: &old,
            max_file,
            new: Files::new(),
            skipped: Vec::new(),
        };
        scan.dir(root, b"")?;
        Ok((scan.new, scan.skipped))
    };
    let (mut new, mut skipped) = scan()?;
    // A file can be away for a moment while it is replaced (`ReplaceFileW`,
    // editors that move the old one aside). Recording that as a deletion would
    // push it, and conflict with the next change from elsewhere. So a file is
    // taken as deleted only when a second look agrees.
    for _ in 0..SETTLE_TRIES {
        if old.keys().all(|path| new.contains_key(path)) {
            break;
        }
        std::thread::sleep(SETTLE);
        let again = scan()?;
        let agreed = again.0 == new;
        (new, skipped) = again;
        if agreed {
            break;
        }
    }
    skipped.sort();
    if new == old {
        return Ok(Committed {
            head: parent,
            skipped,
        });
    }
    let message = match parent {
        None => "Initial commit".to_owned(),
        Some(_) => message(&old, &new),
    };
    let tree = repo.find_tree(write_tree(repo, &new)?)?;
    let signature = signature(repo, author)?;
    let parents = match parent {
        Some(id) => vec![repo.find_commit(id)?],
        None => Vec::new(),
    };
    let parents: Vec<_> = parents.iter().collect();
    let id = repo.commit(
        Some("HEAD"),
        &signature,
        &signature,
        &message,
        &tree,
        &parents,
    )?;
    refresh_index(repo, &tree);
    Ok(Committed {
        head: Some(id),
        skipped,
    })
}

/// Keeps `git status` clean. The commit already exists, so a locked index
/// (another Git program running) is not an error.
pub(crate) fn refresh_index(repo: &Repository, tree: &Tree<'_>) {
    if let Ok(mut index) = repo.index() {
        if index.read_tree(tree).is_ok() {
            let _ = index.write();
        }
    }
}

/// The user's own `user.name` and `user.email`, else the GitHub account.
pub(crate) fn signature(repo: &Repository, author: (&str, &str)) -> Result<Signature<'static>> {
    let config = repo.config()?.snapshot()?;
    let pick = |key: &str, fallback: &str| {
        config
            .get_string(key)
            .ok()
            .map(|v| {
                v.replace(['<', '>', '\n', '\r', '\0'], "")
                    .trim()
                    .to_owned()
            })
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| fallback.to_owned())
    };
    Ok(Signature::now(
        &pick("user.name", author.0),
        &pick("user.email", author.1),
    )?)
}

fn message(old: &Files, new: &Files) -> String {
    let mut changed: Vec<(&[u8], &str)> = Vec::new();
    for (path, entry) in new {
        match old.get(path) {
            None => changed.push((path, "Add")),
            Some(e) if e != entry => changed.push((path, "Update")),
            Some(_) => {}
        }
    }
    changed.extend(
        old.keys()
            .filter(|p| !new.contains_key(*p))
            .map(|p| (p.as_slice(), "Delete")),
    );
    changed.sort_unstable();
    let verb = match changed.first() {
        Some(&(_, v)) if changed.iter().all(|c| c.1 == v) => v,
        _ => "Update",
    };
    let names: Vec<String> = changed
        .iter()
        .map(|(p, _)| String::from_utf8_lossy(p).replace(char::is_control, " "))
        .collect();
    let list = names.join(", ");
    if names.len() == 1 || (names.len() <= 3 && list.len() <= 64) {
        format!("{verb} {list}")
    } else {
        format!("{verb} {} files", names.len())
    }
}

/// A path from a commit that is safe to create under the project root.
pub(crate) fn safe_path(path: &str) -> Result<PathBuf> {
    let bad = |part: &str| {
        // HFS+ ignores these characters in names.
        let visible: String = part
            .chars()
            .filter(|c| !matches!(c, '\u{200c}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{206a}'..='\u{206f}' | '\u{feff}'))
            .collect();
        let trimmed = visible.trim_end_matches(['.', ' ']);
        part.is_empty()
            || part == "."
            || part == ".."
            || trimmed.eq_ignore_ascii_case(".git")
            || trimmed.eq_ignore_ascii_case("git~1")
            || (cfg!(windows) && part.contains(['\\', ':']))
            || part.contains('\0')
    };
    if path.split('/').any(bad) {
        return Err(SyncError::new(ErrorCode::InvalidPath, "Invalid path"));
    }
    Ok(path.split('/').collect())
}

/// What is at `path` on disk right now.
#[derive(Debug, PartialEq, Eq)]
enum OnDisk {
    Absent,
    Content(Oid),
    Other,
}

fn on_disk(root: &Path, relative: &Path) -> Result<OnDisk> {
    let mut path = root.to_path_buf();
    let mut parts = relative.components().peekable();
    while let Some(part) = parts.next() {
        path.push(part);
        let Ok(meta) = fs::symlink_metadata(&path) else {
            return Ok(OnDisk::Absent);
        };
        if parts.peek().is_some() {
            if !meta.is_dir() {
                return Ok(OnDisk::Other);
            }
        } else if meta.file_type().is_symlink() {
            let target = fs::read_link(&path)?;
            let bytes = os_bytes(target.as_os_str()).unwrap_or_default();
            return Ok(OnDisk::Content(Oid::hash_object(ObjectType::Blob, &bytes)?));
        } else if meta.is_file() {
            return Ok(OnDisk::Content(Oid::hash_object(
                ObjectType::Blob,
                &litcius_core::retry::read(&path)?,
            )?));
        }
    }
    Ok(OnDisk::Other)
}

/// Reads a project file without following links.
pub(crate) fn read_working(root: &Path, path: &str) -> Result<Option<Vec<u8>>> {
    let relative = safe_path(path)?;
    let mut full = root.to_path_buf();
    for part in relative.components() {
        full.push(part);
        match fs::symlink_metadata(&full) {
            Ok(m) if m.file_type().is_symlink() => return Ok(None),
            Ok(_) => {}
            Err(_) => return Ok(None),
        }
    }
    Ok(if full.is_file() {
        Some(litcius_core::retry::read(full)?)
    } else {
        None
    })
}

struct Change {
    path: PathBuf,
    name: String,
    old: Option<Entry>,
    new: Option<Entry>,
}

impl Change {
    /// Whether the file still is what was committed (or already what is wanted).
    fn untouched(&self, root: &Path, all: &[Change]) -> Result<bool> {
        let found = on_disk(root, &self.path)?;
        let is = |entry: Option<Entry>| match (&found, entry) {
            (OnDisk::Absent, None) => true,
            (OnDisk::Content(id), Some(e)) => *id == e.id,
            _ => false,
        };
        // The path is only occupied by something this change removes: a
        // case-only rename on a case-insensitive file system, or a file and a
        // folder swapping places.
        let replaces = self.old.is_none() && {
            let name = self.name.to_lowercase();
            all.iter().filter(|c| c.new.is_none()).any(|c| {
                let gone = c.name.to_lowercase();
                gone == name
                    || gone.starts_with(&format!("{name}/"))
                    || name.starts_with(&format!("{gone}/"))
            })
        };
        Ok(is(self.old) || is(self.new) || replaces)
    }
}

/// Outcome of [`apply`].
pub(crate) enum Applied {
    Done,
    /// This file changed since it was committed; commit again and retry.
    Changed(String),
}

/// Writes a file, unless what is there is no longer `found` when it goes into
/// place; then returns `false` and leaves it.
fn write_atomic(
    root: &Path,
    relative: &Path,
    bytes: &[u8],
    mode: u32,
    found: &OnDisk,
) -> Result<bool> {
    let target = root.join(relative);
    let mut dir = root.to_path_buf();
    for part in relative.parent().into_iter().flat_map(Path::components) {
        dir.push(part);
        match fs::symlink_metadata(&dir) {
            Ok(m) if m.is_dir() => {}
            Ok(_) => return Err(SyncError::io("A file is in the way of a folder")),
            Err(_) => fs::create_dir(&dir)?,
        }
    }
    let mut temp = tempfile::Builder::new()
        .prefix(TEMP_PREFIX)
        .tempfile_in(&dir)?;
    temp.write_all(bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let permissions = fs::metadata(&target).map_or_else(
            |_| fs::Permissions::from_mode(if mode & 0o100 != 0 { 0o755 } else { 0o644 }),
            |m| m.permissions(),
        );
        temp.as_file().set_permissions(permissions)?;
    }
    #[cfg(not(unix))]
    let _ = mode;
    temp.as_file().sync_all()?;
    let temp = temp.into_temp_path().keep().map_err(|e| e.error)?;
    let matches = |path: &Path| {
        let now = match fs::symlink_metadata(path)? {
            m if m.is_file() => OnDisk::Content(
                Oid::hash_object(ObjectType::Blob, &fs::read(path)?)
                    .map_err(std::io::Error::other)?,
            ),
            m if m.file_type().is_symlink() => {
                let link = fs::read_link(path)?;
                let bytes = os_bytes(link.as_os_str()).unwrap_or_default();
                OnDisk::Content(
                    Oid::hash_object(ObjectType::Blob, &bytes).map_err(std::io::Error::other)?,
                )
            }
            _ => OnDisk::Other,
        };
        Ok(now == *found)
    };
    let expected = (*found != OnDisk::Absent).then_some(&matches as litcius_core::commit::Matches);
    Ok(litcius_core::commit::replace_if(
        &temp,
        &target,
        expected,
        &|| {},
    )?)
}

/// Turns the working files from `from` into `to`. Nothing is touched unless every
/// affected file still matches `from`; `snapshot` runs before the first write.
pub(crate) fn apply(
    repo: &Repository,
    root: &Path,
    from: &Files,
    to: &Files,
    snapshot: &mut dyn FnMut() -> Result<()>,
    written: &mut Vec<String>,
) -> Result<Applied> {
    let mut changes = Vec::new();
    let paths: HashSet<&Vec<u8>> = from.keys().chain(to.keys()).collect();
    for path in paths {
        let (old, new) = (from.get(path).copied(), to.get(path).copied());
        if old == new {
            continue;
        }
        // Submodule pointers are recorded in the commit but never checked out.
        if old.is_some_and(|e| e.mode == GITLINK) || new.is_some_and(|e| e.mode == GITLINK) {
            continue;
        }
        if new.is_some_and(|e| e.mode == LINK) {
            return Err(SyncError::invalid(
                "The remote changes a symbolic link; merge it with Git",
            ));
        }
        let name = std::str::from_utf8(path)
            .map_err(|_| SyncError::new(ErrorCode::InvalidPath, "File name is not UTF-8"))?;
        changes.push(Change {
            path: safe_path(name)?,
            name: name.to_owned(),
            old,
            new,
        });
    }
    if changes.is_empty() {
        return Ok(Applied::Done);
    }
    // Deletions first, so renames and file/folder swaps work.
    changes.sort_by(|a, b| (a.new.is_some(), &a.name).cmp(&(b.new.is_some(), &b.name)));
    for pass in 0..2 {
        for change in &changes {
            if !change.untouched(root, &changes)? {
                return Ok(Applied::Changed(change.name.clone()));
            }
        }
        if pass == 0 {
            snapshot()?;
        }
    }
    for change in &changes {
        match change.new {
            None => {
                if on_disk(root, &change.path)? == OnDisk::Absent {
                    continue;
                }
                if !change.untouched(root, &changes)? {
                    return Ok(Applied::Changed(change.name.clone()));
                }
                litcius_core::retry::remove_file(root.join(&change.path))?;
                written.push(change.name.clone());
                for dir in change.path.ancestors().skip(1) {
                    if dir.as_os_str().is_empty() || fs::remove_dir(root.join(dir)).is_err() {
                        break;
                    }
                }
            }
            Some(entry) => {
                let found = on_disk(root, &change.path)?;
                if !change.untouched(root, &changes)? {
                    return Ok(Applied::Changed(change.name.clone()));
                }
                let blob = repo.find_blob(entry.id)?;
                if !write_atomic(root, &change.path, blob.content(), entry.mode, &found)? {
                    return Ok(Applied::Changed(change.name.clone()));
                }
                written.push(change.name.clone());
            }
        }
    }
    Ok(Applied::Done)
}

/// Takes back what an [`apply`] that did not finish had written. Files that
/// hold anything else than what it wrote are left alone.
pub(crate) fn roll_back(
    repo: &Repository,
    root: &Path,
    from: &Files,
    to: &Files,
    snapshot: &mut dyn FnMut() -> Result<()>,
    written: &mut Vec<String>,
) -> Result<()> {
    let mut current = from.clone();
    for path in from.keys().chain(to.keys()) {
        let (old, new) = (from.get(path), to.get(path));
        let Ok(name) = std::str::from_utf8(path) else {
            continue;
        };
        if old == new {
            continue;
        }
        let holds_new = match (on_disk(root, &safe_path(name)?)?, new) {
            (OnDisk::Absent, None) => true,
            (OnDisk::Content(id), Some(entry)) => id == entry.id,
            _ => false,
        };
        if holds_new {
            match new {
                Some(entry) => current.insert(path.clone(), *entry),
                None => current.remove(path),
            };
        }
    }
    // A file saved during this is kept, which is what is wanted.
    apply(repo, root, &current, from, snapshot, written).map(drop)
}

const IGNORED: &[&str] = &[
    "*.aux",
    "*.log",
    "*.out",
    "*.toc",
    "*.lof",
    "*.lot",
    "*.fls",
    "*.fdb_latexmk",
    "*.synctex.gz",
    "*.bbl",
    "*.blg",
    "*.bcf",
    "*.run.xml",
    "*.nav",
    "*.snm",
    "*.vrb",
    "*.idx",
    "*.ilg",
    "*.ind",
    ".litcius/build/",
    ".litcius/layout/",
    ".litcius/preview/",
    ".litcius/trash/",
    ".litcius-tmp-*",
];

/// Appends the missing build-output entries to `.gitignore`.
pub(crate) fn ensure_gitignore(root: &Path) -> Result<()> {
    let path = root.join(".gitignore");
    match fs::symlink_metadata(&path) {
        Ok(m) if !m.is_file() => return Ok(()),
        _ => {}
    }
    let mut content = match litcius_core::retry::read(&path) {
        Ok(c) => c,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(e.into()),
    };
    let text = String::from_utf8_lossy(&content).into_owned();
    let present: HashSet<&str> = text.lines().map(str::trim).collect();
    let missing: Vec<&str> = IGNORED
        .iter()
        .copied()
        .filter(|l| !present.contains(l))
        .collect();
    if missing.is_empty() {
        return Ok(());
    }
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    if !content.is_empty() && !content.ends_with(b"\n") {
        content.extend_from_slice(newline.as_bytes());
    }
    for line in missing {
        content.extend_from_slice(line.as_bytes());
        content.extend_from_slice(newline.as_bytes());
    }
    let relative = Path::new(".gitignore");
    let found = on_disk(root, relative)?;
    // Someone else is writing it: try again on the next save.
    write_atomic(root, relative, &content, FILE, &found).map(drop)
}

#[cfg(test)]
mod roll_back_tests {
    use super::*;

    #[test]
    fn only_what_the_merge_wrote_is_taken_back() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let repository = Repository::init(root).unwrap();
        let files = |contents: &[(&str, &str)]| -> Files {
            contents
                .iter()
                .map(|(name, text)| {
                    let id = repository.blob(text.as_bytes()).unwrap();
                    (
                        name.as_bytes().to_vec(),
                        Entry {
                            id,
                            mode: 0o100_644,
                        },
                    )
                })
                .collect()
        };
        let from = files(&[("a", "old a"), ("b", "old b"), ("gone", "old")]);
        let to = files(&[("a", "new a"), ("b", "new b"), ("added", "new")]);
        // As after a merge that stopped half way, with `b` then saved by the user.
        fs::write(root.join("a"), "new a").unwrap();
        fs::write(root.join("b"), "typed since").unwrap();
        fs::write(root.join("added"), "new").unwrap();

        let mut written = Vec::new();
        roll_back(&repository, root, &from, &to, &mut || Ok(()), &mut written).unwrap();

        let read = |name: &str| fs::read_to_string(root.join(name)).ok();
        assert_eq!(read("a").as_deref(), Some("old a"));
        assert_eq!(read("b").as_deref(), Some("typed since"));
        assert_eq!(read("added"), None);
        assert_eq!(read("gone").as_deref(), Some("old"));
    }
}

#[cfg(test)]
mod commit_tests {
    use super::*;

    fn commit(repository: &Repository, root: &Path) -> Committed {
        commit_worktree(repository, root, ("a", "a@example.org"), 1 << 20).unwrap()
    }

    #[test]
    fn a_file_away_for_a_moment_is_not_committed_as_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let repository = Repository::init(root).unwrap();
        fs::write(root.join("main.tex"), "text").unwrap();
        let first = commit(&repository, root).head;

        // As during a save that moves the old file aside before the new one.
        fs::rename(root.join("main.tex"), dir.path().join(".git/aside")).unwrap();
        let back = root.to_path_buf();
        let restore = std::thread::spawn(move || {
            std::thread::sleep(SETTLE / 4);
            fs::rename(back.join(".git/aside"), back.join("main.tex")).unwrap();
        });
        assert_eq!(commit(&repository, root).head, first);
        restore.join().unwrap();

        // A real deletion is still one.
        fs::remove_file(root.join("main.tex")).unwrap();
        let deleted = commit(&repository, root).head;
        assert_ne!(deleted, first);
        assert!(files_at(&repository, deleted).unwrap().is_empty());
    }
}
