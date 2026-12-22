//! Portable workspace-relative paths and containment.
use crate::error::{Error, Result};
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use unicode_normalization::UnicodeNormalization;

const RESERVED: [&str; 30] = [
    "con", "prn", "aux", "nul", "conin$", "conout$", "com1", "com2", "com3", "com4", "com5",
    "com6", "com7", "com8", "com9", "com¹", "com²", "com³", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5",
    "lpt6", "lpt7", "lpt8", "lpt9", "lpt¹", "lpt²", "lpt³",
];

/// Validates one file or directory name, portable across platforms.
pub fn check_name(name: &str) -> Result<()> {
    let bad = |why: &str| Err(Error::path(format!("invalid name {name:?}: {why}")));
    if name.is_empty() || name == "." || name == ".." {
        return bad("empty or relative component");
    }
    if name.len() > 255 {
        return bad("too long");
    }
    if name
        .chars()
        .any(|c| c.is_control() || "/\\<>:\"|?*".contains(c))
    {
        return bad("forbidden character");
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return bad("trailing dot or space");
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_lowercase();
    if RESERVED.contains(&stem.as_str()) {
        return bad("reserved device name");
    }
    Ok(())
}

/// Validates a `/`-separated workspace-relative path.
pub fn check_relative(path: &str) -> Result<()> {
    if path.len() > 1024 {
        return Err(Error::path("path too long"));
    }
    path.split('/').try_for_each(check_name)
}

/// Comparison key under which two names are "the same file" on some platform
/// (case-insensitive and Unicode-normalising file systems).
pub fn fold(name: &str) -> String {
    name.nfc()
        .collect::<String>()
        .to_lowercase()
        .nfc()
        .collect()
}

pub(crate) fn nfc(s: &str) -> String {
    s.nfc().collect()
}

/// True if any component is `.git` or `.litcius`, which artifacts may not use.
pub(crate) fn is_private(rel: &str) -> bool {
    rel.split('/')
        .any(|p| matches!(fold(p).as_str(), ".git" | ".litcius"))
}

/// Finds the directory entry meant by `name`: the exact one, or the only one that
/// differs in Unicode normalisation. Refuses names that collide by case or form.
fn entry_name(dir: &Path, name: &str, seen: &mut Listings) -> Result<Option<OsString>> {
    if !seen.0.contains_key(dir) {
        let mut names: HashMap<String, Vec<OsString>> = HashMap::new();
        match std::fs::read_dir(dir) {
            Ok(entries) => {
                for file in entries.filter_map(|e| e.ok().map(|e| e.file_name())) {
                    if let Some(key) = file.to_str().map(fold) {
                        names.entry(key).or_default().push(file);
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
        seen.0.insert(dir.to_path_buf(), names);
    }
    let matches = seen.0[dir].get(&fold(name)).map_or(&[][..], Vec::as_slice);
    match matches {
        [] => Ok(None),
        [only] => {
            let found = only.to_string_lossy();
            if nfc(&found) == nfc(name) {
                Ok(Some(only.clone()))
            } else {
                Err(Error::path(format!(
                    "{name:?} differs only in case from the existing {found:?}"
                )))
            }
        }
        _ => Err(Error::path(format!(
            "several files are named like {name:?} (case or Unicode form)"
        ))),
    }
}

/// Resolves `rel` below the canonical `root`. Links are followed only while they
/// stay inside the workspace and outside `.git` and `.litcius`.
pub(crate) fn resolve(root: &Path, rel: &str) -> Result<PathBuf> {
    resolve_with(root, rel, &mut Listings::default())
}

/// Folder listings shared by many resolutions, so each folder is read once.
#[derive(Default)]
pub(crate) struct Listings(HashMap<PathBuf, HashMap<String, Vec<OsString>>>);

pub(crate) fn resolve_with(root: &Path, rel: &str, seen: &mut Listings) -> Result<PathBuf> {
    check_relative(rel)?;
    let mut current = root.to_path_buf();
    for part in rel.split('/') {
        match entry_name(&current, part, seen)? {
            Some(found) => current.push(found),
            None => current.push(nfc(part)),
        }
        match std::fs::symlink_metadata(&current) {
            Ok(meta) if meta.file_type().is_symlink() => {
                current = std::fs::canonicalize(&current)
                    .map_err(|_| Error::path(format!("unresolvable link in {rel:?}")))?;
                let inside = current.strip_prefix(root).ok();
                if inside.is_none_or(|p| is_private(&p.to_string_lossy().replace('\\', "/"))) {
                    return Err(Error::path(format!("{rel:?} leaves the workspace")));
                }
            }
            _ => {}
        }
    }
    Ok(current)
}

/// Like [`resolve`] for a file about to be written: the file may not be a link.
pub(crate) fn resolve_for_write(root: &Path, rel: &str) -> Result<PathBuf> {
    let path = resolve(root, rel)?;
    let (parent, name) = rel.rsplit_once('/').unwrap_or(("", rel));
    let parent = if parent.is_empty() {
        root.to_path_buf()
    } else {
        resolve(root, parent)?
    };
    let literal = match entry_name(&parent, name, &mut Listings::default())? {
        Some(found) => parent.join(found),
        None => parent.join(nfc(name)),
    };
    if std::fs::symlink_metadata(&literal).is_ok_and(|m| !m.file_type().is_file()) {
        return Err(Error::path(format!("{rel:?} is not a regular file")));
    }
    Ok(path)
}

/// The path to write in `\input` or `\includegraphics` for `target` when LaTeX
/// runs in `compile_dir`. Both are workspace-relative (`""` is the root).
/// A result containing `..` is refused by TeX's `openin_any=p`.
pub fn latex_path(compile_dir: &str, target: &str) -> String {
    let dir: Vec<&str> = compile_dir
        .split('/')
        .filter(|p| !p.is_empty() && *p != ".")
        .collect();
    let target: Vec<&str> = target.split('/').collect();
    let shared = dir.iter().zip(&target).take_while(|(a, b)| a == b).count();
    let mut out = vec![".."; dir.len() - shared];
    out.extend(&target[shared..]);
    out.join("/")
}
