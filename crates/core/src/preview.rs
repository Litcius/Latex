//! Previews of pictures written in the source (TikZ, chemfig and the like): the
//! user's own TeX sets one snippet after the root document's preamble and ships
//! it on a page of exactly its size. Same rules as a build, never shell escape.
//!
//! TeX works in `.litcius/preview`, named by an ASCII path below the project as
//! the layout pass does: the app data folder may sit under a user name that
//! TeX on Windows cannot spell. The folder is removed after each render, while
//! the build lock is still held, and the page is kept in the app data folder.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::build::{self, BuildRequest};
use crate::error::{Code, CoreError, Result};
use crate::fsops::{atomic_write, hash, walk};
use crate::process::End;
use crate::types::{BuildConfig, Engine, Severity};

/// Part of the cache key: raise it when the page is made differently.
const FORMAT: &str = "1";
const OUT: &str = ".litcius/preview";
pub(crate) const MAX_SNIPPET: usize = 200_000;
const MAX_SECONDS: u64 = 60;
const MAX_ENTRIES: usize = 200;
const MAX_BYTES: u64 = 64 << 20;
const MAX_FAILURES: usize = 200;

const HOOK: &str = "\\AddToHook{begindocument/end}{\\input{litcius-preview-page.tex}}\n";
const PAGE: &str = include_str!("preview.tex");

/// One render at a time; newer requests stop older ones.
#[derive(Default)]
pub(crate) struct Previews {
    pub(crate) run: Mutex<()>,
    /// Requests under way or waiting, by the place on screen they are for.
    requests: Mutex<Vec<(String, Arc<AtomicBool>)>>,
    /// Snippets that did not compile, with the state of the project then.
    failures: Mutex<HashMap<String, (String, CoreError)>>,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

impl Previews {
    /// A token for a new request; an older one for the same `slot` is stopped.
    pub(crate) fn request(&self, slot: &str) -> Arc<AtomicBool> {
        let token = Arc::new(AtomicBool::new(false));
        let mut requests = lock(&self.requests);
        requests.retain(|(other, old)| {
            // nobody else holds it: that request is over
            if Arc::strong_count(old) == 1 {
                return false;
            }
            if other == slot {
                old.store(true, Ordering::SeqCst);
            }
            true
        });
        requests.push((slot.to_string(), token.clone()));
        token
    }

    /// Makes way for a build, or for the application closing.
    pub(crate) fn cancel_all(&self) {
        for (_, token) in lock(&self.requests).drain(..) {
            token.store(true, Ordering::SeqCst);
        }
    }

    pub(crate) fn failure(&self, key: &str, state: &str) -> Option<CoreError> {
        lock(&self.failures)
            .get(key)
            .filter(|(then, _)| then == state)
            .map(|(_, error)| error.clone())
    }

    pub(crate) fn failed(&self, key: String, state: String, error: CoreError) {
        let mut failures = lock(&self.failures);
        if failures.len() >= MAX_FAILURES {
            failures.clear();
        }
        failures.insert(key, (state, error));
    }
}

/// What a snippet is set with.
pub(crate) struct Source {
    pub config: BuildConfig,
    pub engine: Engine,
    pub document: String,
    /// The root document up to `\begin{document}`.
    pub preamble: String,
}

pub(crate) fn preamble(text: &str) -> &str {
    let mut from = 0;
    for line in text.split_inclusive('\n') {
        if let Some(at) = crate::rootdoc::without_comment(line).find("\\begin{document}") {
            return &text[..from + at];
        }
        from += line.len();
    }
    text
}

pub(crate) fn key(project: &str, source: &Source, trusted: bool, snippet: &str) -> String {
    let parts = [
        FORMAT,
        project,
        source.engine.name(),
        if trusted { "trusted" } else { "untrusted" },
        &source.document,
        &source.preamble,
        snippet,
    ];
    hash(&serde_json::to_vec(&parts).unwrap_or_default())
}

/// Every file of the project but the document itself, by size and time: a
/// failure is tried again only when this differs.
pub(crate) fn project_state(root: &Path, document: &str) -> String {
    let mut state = String::new();
    for (path, rel) in walk(root, None) {
        let Ok(meta) = path.metadata() else { continue };
        if rel != document {
            let time = meta.modified().ok();
            state.push_str(&format!("{rel}:{}:{time:?};", meta.len()));
        }
    }
    hash(state.as_bytes())
}

/// The project files a render read, with their contents' hashes.
#[derive(Serialize, Deserialize, Default)]
struct Entry {
    files: BTreeMap<String, String>,
}

fn file_hash(root: &Path, rel: &str) -> Option<String> {
    let path = crate::paths::resolve(root, rel).ok()?;
    Some(hash(&crate::retry::read(path).ok()?))
}

/// The kept page for `key`, if every file it was made from is as it was.
pub(crate) fn cached(cache: &Path, root: &Path, key: &str) -> Option<Vec<u8>> {
    let entry: Entry =
        serde_json::from_slice(&std::fs::read(cache.join(format!("{key}.json"))).ok()?).ok()?;
    let same = entry
        .files
        .iter()
        .all(|(rel, then)| file_hash(root, rel).as_ref() == Some(then));
    if !same {
        return None;
    }
    let file = cache.join(format!("{key}.pdf"));
    let pdf = std::fs::read(&file).ok()?;
    // Recently used entries are kept longest.
    if let Ok(handle) = std::fs::File::options().append(true).open(&file) {
        let _ = handle.set_modified(SystemTime::now());
    }
    Some(pdf)
}

fn keep(cache: &Path, key: &str, entry: &Entry, pdf: &[u8]) -> Result<()> {
    std::fs::create_dir_all(cache)?;
    atomic_write(&cache.join(format!("{key}.pdf")), pdf)?;
    atomic_write(
        &cache.join(format!("{key}.json")),
        &serde_json::to_vec(entry)?,
    )?;
    prune(cache, MAX_ENTRIES, MAX_BYTES);
    Ok(())
}

/// Removes the longest unused pages beyond the limits.
fn prune(cache: &Path, entries: usize, bytes: u64) {
    let Ok(dir) = std::fs::read_dir(cache) else {
        return;
    };
    let mut pages: Vec<(SystemTime, u64, PathBuf)> = dir
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "pdf"))
        .filter_map(|p| {
            let meta = p.metadata().ok()?;
            Some((meta.modified().ok()?, meta.len(), p))
        })
        .collect();
    pages.sort_by_key(|page| std::cmp::Reverse(page.0));
    let mut total = 0;
    for (i, (_, size, path)) in pages.iter().enumerate() {
        total += size;
        if i >= entries || total > bytes {
            // A file another program holds open goes next time.
            let _ = std::fs::remove_file(path);
            let _ = std::fs::remove_file(path.with_extension("json"));
        }
    }
}

fn failure(message: &str, hint: Option<String>) -> CoreError {
    CoreError::new(Code::InvalidInput, message)
        .with_detail(json!({ "reason": "tex", "hint": hint }))
}

/// Whether a render is running or was cut short.
pub(crate) fn leftovers(root: &Path) -> bool {
    root.join(OUT).symlink_metadata().is_ok()
}

/// Removes the work folder. Only for the holder of the build lock: a render
/// holds it for as long as it uses the folder.
pub(crate) fn discard(root: &Path) {
    // never through a link at .litcius
    if crate::paths::resolve(root, ".litcius").is_ok() {
        let _ = crate::retry::on_busy(|| crate::layout::remove(&root.join(OUT)));
    }
}

/// Compiles `snippet` and keeps the page in `cache`. `req.config` names the
/// root document. The caller holds the build lock.
pub(crate) fn render(
    req: &BuildRequest,
    source: &Source,
    snippet: &str,
    cache: &Path,
    key: &str,
) -> Result<Vec<u8>> {
    discard(req.root);
    let result = compile(req, source, snippet, cache, key);
    discard(req.root);
    result
}

fn compile(
    req: &BuildRequest,
    source: &Source,
    snippet: &str,
    cache: &Path,
    key: &str,
) -> Result<Vec<u8>> {
    crate::paths::resolve(req.root, ".litcius")?;
    let work = req.root.join(OUT);
    std::fs::create_dir_all(&work)?;
    // found in the output folder by name; dot folders cannot be named in \input
    std::fs::write(work.join("litcius-preview.tex"), HOOK)?;
    std::fs::write(work.join("litcius-preview-page.tex"), PAGE)?;
    std::fs::write(work.join("litcius-preview-snippet.tex"), snippet)?;
    let options = ["-recorder"];
    let pass = build::single_pass(req, OUT, "litcius-preview.tex", &options)?.ok_or_else(|| {
        CoreError::invalid_input("Tectonic cannot make previews").with_detail(json!({
            "reason": "engine"
        }))
    })?;
    match pass.end {
        End::Cancelled => return Err(CoreError::new(Code::Cancelled, "cancelled")),
        End::TimedOut => {
            return Err(failure("The preview took too long to compile", None)
                .with_detail(json!({ "reason": "timeout" })))
        }
        End::Exited(_) => {}
    }
    let read = |ext: &str| {
        std::fs::read(work.join(format!("{}.{ext}", pass.stem)))
            .map(|b| String::from_utf8_lossy(&b).into_owned())
            .unwrap_or_default()
    };
    let pdf = crate::retry::read(work.join(format!("{}.pdf", pass.stem))).ok();
    match (pass.end, pdf) {
        (End::Exited(true), Some(pdf)) => {
            let mut entry = Entry::default();
            for line in read("fls").lines() {
                let Some(rel) = line
                    .strip_prefix("INPUT ")
                    .and_then(|name| crate::paths::normalize_tool_path(req.root, name))
                else {
                    continue;
                };
                // The preamble stands for the document: its text may change.
                if rel != source.document && !rel.starts_with(OUT) {
                    if let Some(rev) = file_hash(req.root, &rel) {
                        entry.files.insert(rel, rev);
                    }
                }
            }
            keep(cache, key, &entry, &pdf)?;
            Ok(pdf)
        }
        _ => {
            let first = crate::logparse::parse_tex(&read("log"), req.root, Some(&source.document))
                .into_iter()
                .find(|d| d.severity == Severity::Error);
            Err(match first {
                Some(d) => failure(&d.message, d.hint),
                None => failure("The preview did not compile", None),
            })
        }
    }
}

/// How long a render may take.
pub(crate) fn timeout(configured: u64) -> u64 {
    Duration::from_secs(configured)
        .min(Duration::from_secs(MAX_SECONDS))
        .as_secs()
}

pub(crate) fn cache_dir(data: &Path) -> PathBuf {
    data.join("previews").join("cache")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_preamble_ends_at_the_first_begin_document_that_is_not_a_comment() {
        let text = "\\documentclass{article}\n% \\begin{document}\n\\usepackage{tikz}\n\\begin{document}\nx";
        assert_eq!(
            preamble(text),
            "\\documentclass{article}\n% \\begin{document}\n\\usepackage{tikz}\n"
        );
    }

    #[test]
    fn the_cache_keeps_the_most_recently_used_pages() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["a", "b", "c"] {
            keep(dir.path(), name, &Entry::default(), b"%PDF").unwrap();
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(cached(dir.path(), dir.path(), "a").is_some());
        prune(dir.path(), 2, 100);
        assert!(cached(dir.path(), dir.path(), "a").is_some());
        assert!(cached(dir.path(), dir.path(), "b").is_none());
        prune(dir.path(), 2, 4);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
    }
}
