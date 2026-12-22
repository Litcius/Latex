//! Atomic writes, encodings, the file tree and project walking.
use crate::error::{CoreError, Result};
use crate::types::{Encoding, FileNode, Rev};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

pub const TEMP_PREFIX: &str = ".litcius-tmp-";

pub fn hash(bytes: &[u8]) -> Rev {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// A process-unique, time-ordered token.
pub fn unique_id() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    format!(
        "{:024x}-{:x}-{:04x}",
        nanos,
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    )
}

pub fn now_rfc3339() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

/// Writes through a temporary file in the same directory, keeping permissions.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = write_temp(path, bytes)?;
    crate::retry::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.into()
    })
}

/// Like [`atomic_write`], but only over a file with revision `expected`, or to
/// a free name for `None`. See [`crate::commit`] for what this guarantees.
/// Returns `false` if the file is not so, and leaves it alone.
pub fn atomic_write_if(path: &Path, bytes: &[u8], expected: Option<&str>) -> Result<bool> {
    write_if(path, bytes, expected, &|| {}, &|| {})
}

fn write_if(
    path: &Path,
    bytes: &[u8],
    expected: Option<&str>,
    synced: &dyn Fn(),
    checked: &dyn Fn(),
) -> Result<bool> {
    let tmp = write_temp(path, bytes)?;
    synced();
    let matches = |p: &Path| Ok(Some(hash(&std::fs::read(p)?).as_str()) == expected);
    let expected = expected.map(|_| &matches as crate::commit::Matches);
    Ok(crate::commit::replace_if(&tmp, path, expected, checked)?)
}

/// The new content, on disk beside `path` and with its permissions.
fn write_temp(path: &Path, bytes: &[u8]) -> Result<PathBuf> {
    let dir = path
        .parent()
        .ok_or_else(|| CoreError::invalid_path("no parent directory"))?;
    let tmp = dir.join(format!("{TEMP_PREFIX}{}", unique_id()));
    let write = || -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        file.write_all(bytes)?;
        if let Ok(meta) = std::fs::metadata(path) {
            file.set_permissions(meta.permissions())?;
        }
        file.sync_all()
    };
    match write() {
        Ok(()) => Ok(tmp),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e.into())
        }
    }
}

/// Decodes text bytes. Binary content (containing NUL) is refused.
pub fn decode(bytes: &[u8]) -> Result<(String, Encoding)> {
    if bytes.contains(&0) {
        return Err(CoreError::invalid_input("this is a binary file, not text"));
    }
    if let Some(rest) = bytes.strip_prefix(b"\xEF\xBB\xBF") {
        if let Ok(s) = std::str::from_utf8(rest) {
            return Ok((s.to_string(), Encoding::Utf8Bom));
        }
    }
    Ok(match std::str::from_utf8(bytes) {
        Ok(s) => (s.to_string(), Encoding::Utf8),
        Err(_) => (bytes.iter().map(|&b| b as char).collect(), Encoding::Latin1),
    })
}

pub fn encode(text: &str, encoding: Encoding) -> Result<Vec<u8>> {
    Ok(match encoding {
        Encoding::Utf8 => text.as_bytes().to_vec(),
        Encoding::Utf8Bom => {
            let body = text.strip_prefix('\u{feff}').unwrap_or(text);
            [b"\xEF\xBB\xBF".as_slice(), body.as_bytes()].concat()
        }
        Encoding::Latin1 => text
            .chars()
            .map(|c| {
                u8::try_from(u32::from(c)).map_err(|_| {
                    CoreError::invalid_input(format!("{c:?} cannot be saved as latin1"))
                })
            })
            .collect::<Result<_>>()?,
    })
}

/// Directory names never shown, searched, watched, exported or snapshotted.
pub fn is_private_dir(name: &str) -> bool {
    name == ".git" || name == ".litcius"
}

/// All regular files below `root` (links are not followed), skipping private
/// directories and `skip`. Returns (absolute path, relative `/` path).
pub fn walk(root: &Path, skip: Option<&Path>) -> Vec<(PathBuf, String)> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                if !is_private_dir(&name) && Some(path.as_path()) != skip {
                    stack.push(path);
                }
            } else if kind.is_file() && !name.starts_with(TEMP_PREFIX) {
                if let Some(rel) = crate::paths::to_relative(root, &path) {
                    out.push((path, rel));
                }
            }
        }
    }
    out.sort_by(|a, b| a.1.cmp(&b.1));
    out
}

/// Links and junctions that resolve outside `root` (or cannot be resolved),
/// anywhere below it except `skip`. `.git` is included: TeX can read through it.
pub fn escaping_links(root: &Path, skip: Option<&Path>, limit: usize) -> Result<Vec<String>> {
    let mut found = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir)? {
            let entry = entry?;
            let path = entry.path();
            let kind = entry.file_type()?;
            if kind.is_symlink() {
                if !dunce::canonicalize(&path).is_ok_and(|t| t.starts_with(root)) {
                    found.extend(crate::paths::to_relative(root, &path));
                }
            } else if kind.is_dir() && Some(path.as_path()) != skip {
                stack.push(path);
            }
        }
    }
    found.sort();
    found.truncate(limit);
    Ok(found)
}

const MAX_TREE_DEPTH: usize = 32;

pub fn tree(root: &Path, skip: Option<&Path>) -> FileNode {
    fn children(root: &Path, dir: &Path, skip: Option<&Path>, depth: usize) -> Vec<FileNode> {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return Vec::new();
        };
        let mut nodes: Vec<FileNode> = entries
            .flatten()
            .filter_map(|entry| {
                let path = entry.path();
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with(TEMP_PREFIX) {
                    return None;
                }
                let link = entry.file_type().ok()?.is_symlink();
                // Links leaving the project are hidden; linked directories are not descended.
                if link && !dunce::canonicalize(&path).ok()?.starts_with(root) {
                    return None;
                }
                let meta = std::fs::metadata(&path).ok()?;
                let is_dir = meta.is_dir();
                if is_dir && (is_private_dir(&name) || Some(path.as_path()) == skip) {
                    return None;
                }
                Some(FileNode {
                    path: crate::paths::to_relative(root, &path)?,
                    name,
                    kind: if is_dir { "dir" } else { "file" },
                    size: if is_dir { 0 } else { meta.len() },
                    children: is_dir.then(|| {
                        if link || depth >= MAX_TREE_DEPTH {
                            Vec::new()
                        } else {
                            children(root, &path, skip, depth + 1)
                        }
                    }),
                })
            })
            .collect();
        nodes.sort_by(|a, b| {
            (a.kind != "dir", a.name.to_lowercase()).cmp(&(b.kind != "dir", b.name.to_lowercase()))
        });
        nodes
    }
    FileNode {
        path: String::new(),
        name: root
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        kind: "dir",
        size: 0,
        children: Some(children(root, root, skip, 0)),
    }
}

pub fn copy_recursive(from: &Path, to: &Path) -> Result<()> {
    let meta = std::fs::symlink_metadata(from)?;
    if meta.is_dir() {
        std::fs::create_dir(to)?;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            copy_recursive(&entry.path(), &to.join(entry.file_name()))?;
        }
    } else if meta.is_file() {
        std::fs::copy(from, to)?;
    }
    // Links are not duplicated.
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodings_round_trip_bytes() {
        for bytes in [
            b"a\r\nb\r\n".to_vec(),
            b"\xEF\xBB\xBFhello\r\n".to_vec(),
            b"caf\xE9 \xFF\r\n".to_vec(),
            "한글\n".as_bytes().to_vec(),
        ] {
            let (text, enc) = decode(&bytes).unwrap();
            assert_eq!(encode(&text, enc).unwrap(), bytes);
        }
        assert!(decode(b"a\0b").is_err());
        assert!(encode("한", Encoding::Latin1).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn atomic_write_keeps_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("f");
        atomic_write(&file, b"1").unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o750)).unwrap();
        atomic_write(&file, b"2").unwrap();
        assert_eq!(
            std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o750
        );
        assert_eq!(std::fs::read(&file).unwrap(), b"2");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_write_from_outside_during_the_save_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("main.tex");
        let old = hash(b"old");
        let outside = || std::fs::write(&file, "theirs").unwrap();
        let nothing = || {};
        // Once after our data is on disk, and once after the last check.
        type Point<'a> = (&'a dyn Fn(), &'a dyn Fn());
        let points: [Point; 2] = [(&outside, &nothing), (&nothing, &outside)];
        for (synced, checked) in points {
            std::fs::write(&file, "old").unwrap();
            let done = write_if(&file, b"ours", Some(&old), synced, checked).unwrap();
            assert!(!done);
            assert_eq!(std::fs::read(&file).unwrap(), b"theirs");
            assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        }
    }
}
