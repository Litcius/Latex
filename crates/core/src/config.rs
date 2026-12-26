//! `.litcius/project.json`: optional, tolerant, unknown fields preserved.
use crate::error::{CoreError, Result};
use crate::types::{BuildConfig, Engine};
use serde_json::{Map, Value};
use std::path::Path;

pub const DEFAULT_BUILD_DIR: &str = ".litcius/build";
pub const CONFIG: &str = ".litcius/project.json";

/// Whether the build directory is Litcius' own, hence private and disposable.
pub fn is_private_build_dir(dir: &str) -> bool {
    dir.starts_with(".litcius/")
}

/// Characters that could be interpreted by the shell latexmk uses to run tools.
pub fn shell_safe(path: &str) -> bool {
    !path.starts_with('-')
        && !path
            .chars()
            .any(|c| c.is_control() || "\"'`$\\;&|<>*?!%#^{}~".contains(c))
}

pub fn check_build_dir(root: &Path, dir: &str) -> Result<()> {
    crate::paths::resolve(root, dir)?;
    let mut parts = dir.split('/');
    let first = parts.next().unwrap_or("");
    // Inside `.litcius` everything is deletable output, so the trash is off limits.
    let reserved = first.eq_ignore_ascii_case(".litcius")
        && parts.next().is_none_or(|p| {
            ["trash", "layout", "preview", "project.json"]
                .iter()
                .any(|r| p.eq_ignore_ascii_case(r))
        });
    if first.eq_ignore_ascii_case(".git") || reserved || !shell_safe(dir) {
        return Err(CoreError::invalid_path(format!(
            "{dir:?} cannot be the build directory"
        )));
    }
    Ok(())
}

fn read_map(root: &Path) -> Map<String, Value> {
    crate::paths::resolve(root, CONFIG)
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| match v {
            Value::Object(m) => Some(m),
            _ => None,
        })
        .unwrap_or_default()
}

pub fn load(root: &Path) -> BuildConfig {
    let map = read_map(root);
    fn get<T: serde::de::DeserializeOwned>(map: &Map<String, Value>, key: &str, default: T) -> T {
        map.get(key)
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or(default)
    }
    let d = BuildConfig::default();
    let mut c = BuildConfig {
        root_document: get(&map, "rootDocument", d.root_document),
        engine: get::<Engine>(&map, "engine", d.engine),
        use_latexmk: get(&map, "useLatexmk", d.use_latexmk),
        extra_args: get(&map, "extraArgs", d.extra_args),
        build_dir: get(&map, "buildDir", d.build_dir),
        timeout_secs: get(&map, "timeoutSecs", d.timeout_secs),
        auto_compile: get(&map, "autoCompile", d.auto_compile),
        shell_escape: get(&map, "shellEscape", d.shell_escape),
    };
    c.timeout_secs = c.timeout_secs.clamp(1, 3600);
    if check_build_dir(root, &c.build_dir).is_err() {
        c.build_dir = DEFAULT_BUILD_DIR.to_string();
    }
    c
}

pub fn save(root: &Path, config: &BuildConfig) -> Result<()> {
    check_build_dir(root, &config.build_dir)?;
    if let Some(doc) = &config.root_document {
        crate::paths::resolve(root, doc)?;
    }
    let mut map = read_map(root);
    if let Value::Object(new) = serde_json::to_value(config)? {
        map.extend(new);
    }
    let path = crate::paths::resolve(root, CONFIG)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    crate::fsops::atomic_write(&path, &serde_json::to_vec_pretty(&map)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tolerant_and_preserving() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        assert_eq!(load(&root), BuildConfig::default());
        std::fs::create_dir(root.join(".litcius")).unwrap();
        std::fs::write(root.join(CONFIG), "{ not json").unwrap();
        assert_eq!(load(&root), BuildConfig::default());
        std::fs::write(
            root.join(CONFIG),
            r#"{"engine":"xelatex","buildDir":"../../x","timeoutSecs":"soon","future":{"a":1}}"#,
        )
        .unwrap();
        let mut c = load(&root);
        assert_eq!(c.engine, Engine::Xelatex);
        assert_eq!(c.build_dir, DEFAULT_BUILD_DIR);
        assert_eq!(c.timeout_secs, 120);
        c.auto_compile = true;
        save(&root, &c).unwrap();
        let text = std::fs::read_to_string(root.join(CONFIG)).unwrap();
        assert!(text.contains("\"future\""), "{text}");
        c.build_dir = ".git/x".into();
        assert!(save(&root, &c).is_err());
    }
}
