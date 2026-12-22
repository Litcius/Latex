//! Project-relative path validation and containment.
use crate::error::{CoreError, Result};
use std::path::{Path, PathBuf};

const RESERVED: [&str; 22] = [
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
    "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// Validates one file or directory name (no separators), portable across platforms.
pub fn check_name(name: &str) -> Result<()> {
    let bad = |why: &str| {
        Err(CoreError::invalid_path(format!(
            "invalid name {name:?}: {why}"
        )))
    };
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
        .to_ascii_lowercase();
    if RESERVED.contains(&stem.as_str()) {
        return bad("reserved device name");
    }
    Ok(())
}

/// Validates a `/`-separated project-relative path.
pub fn check_relative(path: &str) -> Result<()> {
    if path.is_empty() {
        return Err(CoreError::invalid_path("empty path"));
    }
    path.split('/').try_for_each(check_name)
}

/// Resolves `rel` under the canonical `root`, following links of the existing part
/// and rejecting anything that lands outside the root.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf> {
    check_relative(rel)?;
    let mut current = root.to_path_buf();
    for part in rel.split('/') {
        current.push(part);
        match std::fs::symlink_metadata(&current) {
            Ok(meta) if meta.file_type().is_symlink() => {
                // A dangling link cannot be verified, so it is rejected too.
                current = dunce::canonicalize(&current).map_err(|_| {
                    CoreError::invalid_path(format!("unresolvable link in {rel:?}"))
                })?;
                if !current.starts_with(root) {
                    return Err(CoreError::invalid_path(format!(
                        "{rel:?} leaves the project"
                    )));
                }
            }
            _ => {}
        }
    }
    Ok(current)
}

/// Like [`resolve`] but keeps the final component unfollowed (for rename/delete).
pub fn resolve_entry(root: &Path, rel: &str) -> Result<PathBuf> {
    resolve(root, rel)?;
    match rel.rsplit_once('/') {
        Some((parent, name)) => Ok(resolve(root, parent)?.join(name)),
        None => Ok(root.join(rel)),
    }
}

/// `/`-separated path of `path` relative to `root`, if it is inside.
pub fn to_relative(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let parts: Vec<_> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect();
    (!parts.is_empty()).then(|| parts.join("/"))
}

/// `path` below `folder`, both with `/`. With `any_case` (Windows), tools may
/// spell the drive letter or a folder in another case than we do.
fn strip_folder<'a>(path: &'a str, folder: &str, any_case: bool) -> Option<&'a str> {
    let mut end = 0;
    let mut rest = path.chars();
    for expected in folder.chars() {
        let found = rest.next()?;
        if found != expected && !(any_case && found.to_lowercase().eq(expected.to_lowercase())) {
            return None;
        }
        end += found.len_utf8();
    }
    path[end..].strip_prefix('/')
}

/// Normalizes a path written by a TeX tool (`./a/b.tex`, absolute, `a/./b`) to a
/// project-relative one. Returns `None` for files outside the project.
pub fn normalize_tool_path(root: &Path, raw: &str) -> Option<String> {
    let raw = raw.trim().trim_matches('"').replace('\\', "/");
    let root_s = root.to_string_lossy().replace('\\', "/");
    let mut rest = raw.as_str();
    if let Some(stripped) = strip_folder(rest, &root_s, cfg!(windows)) {
        rest = stripped;
    } else if rest.starts_with('/') || rest.get(1..2) == Some(":") {
        return None;
    }
    let mut parts: Vec<&str> = Vec::new();
    for part in rest.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            p => parts.push(p),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_escapes_and_windows_forms() {
        for bad in [
            "",
            "..",
            "../a",
            "a/../b",
            "/etc/passwd",
            "\\\\host\\x",
            "a\\b",
            "C:/x",
            "c:x",
            "a//b",
            "./a",
            "CON",
            "sub/aux.tex",
            "lpt1.log",
            "a.",
            "a ",
            "a\0b",
            "a/.",
        ] {
            assert!(check_relative(bad).is_err(), "{bad:?} accepted");
        }
        for good in [
            "main.tex",
            "a/b/c.png",
            ".latexmkrc",
            "main.aux",
            "한글 파일.tex",
        ] {
            assert!(check_relative(good).is_ok(), "{good:?} rejected");
        }
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_cannot_escape() {
        let tmp = tempfile::tempdir().unwrap();
        let base = dunce::canonicalize(tmp.path()).unwrap();
        let root = base.join("p");
        std::fs::create_dir_all(root.join("real")).unwrap();
        std::fs::write(base.join("secret"), "s").unwrap();
        std::os::unix::fs::symlink(&base, root.join("out")).unwrap();
        std::os::unix::fs::symlink(base.join("nothing"), root.join("dangling")).unwrap();
        std::os::unix::fs::symlink(root.join("real"), root.join("in")).unwrap();
        assert!(resolve(&root, "out/secret").is_err());
        assert!(resolve(&root, "out/new.tex").is_err());
        assert!(resolve(&root, "dangling").is_err());
        assert_eq!(resolve(&root, "in/a.tex").unwrap(), root.join("real/a.tex"));
    }

    #[test]
    fn normalizes_tool_paths() {
        let root = Path::new("/p/q");
        assert_eq!(
            normalize_tool_path(root, "/p/q/./a.tex").as_deref(),
            Some("a.tex")
        );
        assert_eq!(
            normalize_tool_path(root, "./c/one.tex").as_deref(),
            Some("c/one.tex")
        );
        assert_eq!(normalize_tool_path(root, "/usr/share/x.sty"), None);
        assert_eq!(normalize_tool_path(root, "../x.tex"), None);
    }

    #[test]
    fn windows_paths_match_in_any_case_and_with_hangul() {
        let root = "C:/Users/\u{d64d}\u{ae38}\u{b3d9}/My Paper";
        let file = "c:/users/\u{d64d}\u{ae38}\u{b3d9}/my paper/./a b.tex";
        assert_eq!(strip_folder(file, root, true), Some("./a b.tex"));
        assert_eq!(strip_folder(file, root, false), None);
        assert_eq!(strip_folder("C:/Users/x", root, true), None);
    }
}
