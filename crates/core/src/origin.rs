//! Whether a project that was started in Litcius still holds only what was
//! written here. Where a compiler cannot be confined, that is what lets such a
//! project build without being trusted.
//!
//! Litcius remembers the revision of every file it writes from a template or
//! from the editor. A file with any other content came from elsewhere: copied in,
//! imported, pulled by a sync, or edited by another program. Raster images and
//! PDFs do not count, as TeX only places them.

use std::collections::BTreeMap;
use std::io::Read as _;
use std::path::Path;

use crate::fsops::{hash, TEMP_PREFIX};

/// Revisions written by Litcius, by project path.
pub type Written = BTreeMap<String, Vec<String>>;

/// Older revisions of one file that are still recognised.
const KEPT: usize = 40;

/// Git's own data, and what Litcius generates or has thrown away.
fn skipped(rel: &str, name: &str) -> bool {
    name == ".git" || rel == ".litcius/build" || rel == ".litcius/trash"
}

/// Files that no compiler reads as text, and that other tools write by themselves.
fn harmless(name: &str) -> bool {
    name.starts_with(TEMP_PREFIX)
        || [
            ".gitignore",
            ".gitattributes",
            ".DS_Store",
            "Thumbs.db",
            "desktop.ini",
        ]
        .contains(&name)
}

fn is_picture(path: &Path) -> bool {
    let mut head = [0; 8];
    let Ok(read) = std::fs::File::open(path).and_then(|mut f| f.read(&mut head)) else {
        return false;
    };
    let head = &head[..read];
    head.starts_with(b"\x89PNG\r\n\x1a\n")
        || head.starts_with(b"\xff\xd8\xff")
        || head.starts_with(b"%PDF-")
}

pub fn knows(written: &Written, rev: &str) -> bool {
    written.values().any(|revs| revs.iter().any(|r| r == rev))
}

pub fn add(written: &mut Written, path: &str, rev: String) {
    let revs = written.entry(path.to_string()).or_default();
    revs.retain(|r| *r != rev);
    revs.push(rev);
    if revs.len() > KEPT {
        revs.remove(0);
    }
}

/// Up to `limit` files that Litcius did not write. Links are left to the link
/// check: what they lead to inside the project is looked at where it lies.
pub fn foreign(root: &Path, written: &Written, limit: usize) -> Vec<String> {
    let mut found = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            // What cannot be listed cannot be vouched for.
            found.push(crate::paths::to_relative(root, &dir).unwrap_or_default());
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            let rel = crate::paths::to_relative(root, &path).unwrap_or_else(|| name.clone());
            let Ok(kind) = entry.file_type() else {
                found.push(rel);
                continue;
            };
            if kind.is_symlink() || skipped(&rel, &name) {
                continue;
            }
            if kind.is_dir() {
                stack.push(path);
            } else if !harmless(&name)
                && !is_picture(&path)
                && !crate::retry::read(&path).is_ok_and(|b| knows(written, &hash(&b)))
            {
                found.push(rel);
            }
            if found.len() >= limit {
                return found;
            }
        }
    }
    found
}
