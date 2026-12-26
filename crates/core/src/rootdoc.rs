//! Root document detection and `% !TEX` magic comments.
use std::path::Path;

fn head(path: &Path) -> Option<String> {
    use std::io::Read;
    let mut buf = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(256 * 1024)
        .read_to_end(&mut buf)
        .ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

/// Value of `% !TEX <key> = value` near the top of a file.
pub fn magic(text: &str, key: &str) -> Option<String> {
    text.lines().take(20).find_map(|line| {
        let rest = line.trim_start().strip_prefix('%')?.trim_start();
        let rest = rest
            .get(..4)
            .filter(|p| p.eq_ignore_ascii_case("!tex"))
            .map(|_| &rest[4..])?;
        let (k, v) = rest.split_once('=')?;
        let k = k.trim().to_ascii_lowercase();
        let k = k.strip_prefix("ts-").unwrap_or(&k);
        (k == key).then(|| v.trim().to_string())
    })
}

pub(crate) fn without_comment(line: &str) -> &str {
    let mut escaped = false;
    for (i, c) in line.char_indices() {
        if c == '%' && !escaped {
            return &line[..i];
        }
        escaped = c == '\\' && !escaped;
    }
    line
}

pub fn has_documentclass(text: &str) -> bool {
    text.lines()
        .any(|l| without_comment(l).contains("\\documentclass"))
}

/// Magic-root targets first, then `main.tex`, then by depth and name.
pub fn candidates(root: &Path, skip: Option<&Path>) -> Vec<String> {
    let mut found = Vec::new();
    let mut targets = Vec::new();
    for (path, rel) in crate::fsops::walk(root, skip) {
        if !rel.to_ascii_lowercase().ends_with(".tex") {
            continue;
        }
        let Some(text) = head(&path) else { continue };
        if let Some(target) = magic(&text, "root") {
            let dir = rel.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
            let joined = format!("{}/{dir}/{target}", root.to_string_lossy());
            if let Some(t) = crate::paths::normalize_tool_path(root, &joined) {
                if crate::paths::resolve(root, &t).is_ok_and(|p| p.is_file()) {
                    targets.push(t);
                }
            }
        }
        if has_documentclass(&text) {
            found.push(rel);
        }
    }
    found.sort_by_key(|p| {
        let name = p.rsplit('/').next().unwrap_or(p).to_ascii_lowercase();
        (name != "main.tex", p.matches('/').count(), p.clone())
    });
    targets.sort();
    targets.dedup();
    found.retain(|f| !targets.contains(f));
    targets.extend(found);
    targets
}

pub fn program_of(path: &Path) -> Option<crate::types::Engine> {
    let text = head(path)?;
    let program = magic(&text, "program").or_else(|| magic(&text, "engine"))?;
    crate::types::Engine::parse(&program)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_roots_and_magic() {
        assert!(has_documentclass("\\documentclass{a}"));
        assert!(!has_documentclass("% \\documentclass{a}\ntext 100\\% \n"));
        assert_eq!(
            magic("% !TEX program = xelatex\n", "program").as_deref(),
            Some("xelatex")
        );
        assert_eq!(
            magic("%!TeX root=../main.tex", "root").as_deref(),
            Some("../main.tex")
        );

        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        std::fs::create_dir(root.join("sub")).unwrap();
        std::fs::write(root.join("a.tex"), "\\documentclass{article}").unwrap();
        std::fs::write(root.join("main.tex"), "\\documentclass{article}").unwrap();
        assert_eq!(candidates(&root, None), ["main.tex", "a.tex"]);
        std::fs::write(root.join("sub/c.tex"), "% !TEX root = ../a.tex\n").unwrap();
        assert_eq!(candidates(&root, None), ["a.tex", "main.tex"]);
    }
}
