//! Where the figures of the last build are on its pages.
//!
//! The user's build is left alone. On request the same sources are compiled
//! once more into `.litcius/layout`, with `hook.tex` added on the command
//! line, under the build's own restrictions. The result is used only if its
//! pages are those of the build the user sees. See
//! `docs/architecture/layout-editor.md`.
mod records;

use crate::build::{self, BuildRequest};
use crate::error::{Code, Result};
use crate::fsops::{atomic_write, hash, unique_id, walk};
use crate::process::End;
use crate::synctex::SyncTex;
use crate::types::{BuildConfig, Rev};
pub use records::{Float, Graphic};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

const HOOK: &str = include_str!("hook.tex");
const OUT: &str = ".litcius/layout";
/// Most source bytes hashed for one build.
const MAX_HASHED: u64 = 64 << 20;
/// Files the compiler reads back on the next pass.
const READ_BACK: [&str; 16] = [
    "aux", "bbl", "toc", "lof", "lot", "out", "nav", "snm", "vrb", "ind", "gls", "nls", "lol",
    "loa", "brf", "thm",
];
/// Sources whose change makes positions out of date.
const SOURCES: [&str; 8] = ["tex", "sty", "cls", "ltx", "def", "cfg", "clo", "bib"];

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutMap {
    /// `None` when the positions can be used, else why they cannot:
    /// `noBuild`, `stale`, `engine`, `notTrusted`, `toolMissing`, `failed`,
    /// `differs` or `cancelled`.
    pub reason: Option<String>,
    pub pdf_rev: Option<Rev>,
    /// The compiled revision of every source file.
    pub files: BTreeMap<String, Rev>,
    pub floats: Vec<Float>,
}

fn unavailable(reason: &str) -> LayoutMap {
    LayoutMap {
        reason: Some(reason.into()),
        ..LayoutMap::default()
    }
}

fn extension(rel: &str) -> &str {
    rel.rsplit_once('.').map_or("", |(_, e)| e)
}

/// Revisions of the project's sources as they are now.
pub fn source_revs(root: &Path, config: &BuildConfig) -> BTreeMap<String, Rev> {
    let output = format!("{}/", config.build_dir);
    let mut total = 0;
    walk(root, None)
        .into_iter()
        .filter(|(_, rel)| !rel.starts_with('.') && !rel.starts_with(&output))
        .filter(|(_, rel)| SOURCES.contains(&extension(rel)))
        .take(2000)
        .filter_map(|(path, rel)| {
            let meta = std::fs::metadata(&path).ok()?;
            total += meta.len();
            (meta.len() < 8 << 20 && total <= MAX_HASHED).then_some(())?;
            Some((rel, hash(&std::fs::read(path).ok()?)))
        })
        .collect()
}

pub fn forget(keep_dir: &Path) {
    let _ = std::fs::remove_dir_all(keep_dir.join("layout"));
}

/// After a successful build: what a later layout pass needs, kept outside the
/// project so that nothing else can change it.
pub fn keep(root: &Path, config: &BuildConfig, keep_dir: &Path, sources: BTreeMap<String, Rev>) {
    let dir = keep_dir.join("layout");
    let _ = std::fs::remove_dir_all(&dir);
    let save = || -> Result<()> {
        let build = crate::paths::resolve(root, &config.build_dir)?;
        let mut total = 0;
        for (path, _) in walk(&build, None) {
            let Ok(rel) = path.strip_prefix(&build) else {
                continue;
            };
            let name = rel.to_string_lossy();
            if !READ_BACK.contains(&extension(&name)) || !path.symlink_metadata()?.is_file() {
                continue;
            }
            total += path.metadata()?.len();
            if total > 64 << 20 {
                break;
            }
            let target = dir.join("aux").join(rel);
            std::fs::create_dir_all(target.parent().unwrap_or(&dir))?;
            std::fs::copy(&path, target)?;
        }
        std::fs::create_dir_all(&dir)?;
        atomic_write(&dir.join("sources.json"), &serde_json::to_vec(&sources)?)
    };
    // Never a reason for the build to fail: the map is then unavailable.
    if save().is_err() {
        let _ = std::fs::remove_dir_all(&dir);
    }
}

pub(crate) fn remove(path: &Path) -> std::io::Result<()> {
    match path.symlink_metadata() {
        Ok(m) if m.is_dir() => std::fs::remove_dir_all(path),
        // a link someone put there is removed, not followed
        Ok(_) => std::fs::remove_file(path).or_else(|_| std::fs::remove_dir(path)),
        Err(_) => Ok(()),
    }
}

/// Whether a pass is running or was cut short.
pub(crate) fn leftovers(root: &Path) -> bool {
    root.join(OUT).symlink_metadata().is_ok()
}

/// Removes what a pass that was cut short left in the project. Those files
/// would count as not written here (see `origin`).
pub(crate) fn discard(root: &Path) {
    if crate::paths::resolve(root, ".litcius").is_ok() {
        let _ = remove(&root.join(OUT));
    }
}

/// The map for the build in `req.keep_dir`, compiling once if it is not cached.
pub fn map(req: &BuildRequest) -> Result<LayoutMap> {
    let dir = req.keep_dir.join("layout");
    let pdf = std::fs::read(build::kept_pdf(req.keep_dir)).ok();
    let sources: Option<BTreeMap<String, Rev>> = std::fs::read(dir.join("sources.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok());
    let (Some(pdf), Some(sources)) = (pdf, sources) else {
        return Ok(unavailable("noBuild"));
    };
    if source_revs(req.root, req.config) != sources {
        return Ok(unavailable("stale"));
    }
    let pdf_rev = hash(&pdf);
    let cache = dir.join("map.json");
    let cached: Option<LayoutMap> = std::fs::read(&cache)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok());
    if let Some(map) = cached.filter(|m| m.pdf_rev.as_ref() == Some(&pdf_rev)) {
        return Ok(map);
    }
    let out = req.root.join(OUT);
    // never through a link at .litcius
    crate::paths::resolve(req.root, ".litcius")?;
    remove(&out)?;
    let result = compile(req, &dir, &out);
    discard(req.root);
    // positions of a source that changed under the compiler are of neither
    if source_revs(req.root, req.config) != sources {
        return Ok(unavailable("stale"));
    }
    let mut map = match result {
        Ok(map) => map,
        Err(e) if e.code == Code::NotTrusted => return Ok(unavailable("notTrusted")),
        Err(e) if e.code == Code::ToolMissing => return Ok(unavailable("toolMissing")),
        Err(e) => return Err(e),
    };
    map.pdf_rev = Some(pdf_rev);
    map.files = sources;
    if map.reason.is_none() {
        atomic_write(&cache, &serde_json::to_vec(&map)?)?;
    }
    Ok(map)
}

fn compile(req: &BuildRequest, kept: &Path, out: &Path) -> Result<LayoutMap> {
    std::fs::create_dir_all(out)?;
    // \include writes next to its file's name, so folders must exist
    for (_, rel) in walk(req.root, None) {
        if let Some((folder, _)) = rel.rsplit_once('/') {
            if rel.ends_with(".tex") && !folder.split('/').any(|p| p.starts_with('.')) {
                if let Ok(target) = crate::paths::resolve(req.root, &format!("{OUT}/{folder}")) {
                    std::fs::create_dir_all(target)?;
                }
            }
        }
    }
    let aux = kept.join("aux");
    for (path, _) in walk(&aux, None) {
        if let Ok(rel) = path.strip_prefix(&aux) {
            let target = out.join(rel);
            std::fs::create_dir_all(target.parent().unwrap_or(out))?;
            std::fs::copy(&path, target)?;
        }
    }
    // found in the output folder by name; dot folders cannot be named in \input
    let hook = format!("litcius-hook-{}.tex", unique_id());
    std::fs::write(out.join(&hook), HOOK)?;
    let Some(pass) = build::single_pass(req, OUT, &hook, &[])? else {
        return Ok(unavailable("engine"));
    };
    let pdf = out.join(format!("{}.pdf", pass.stem));
    match pass.end {
        End::Cancelled => return Ok(unavailable("cancelled")),
        End::Exited(true) if pdf.is_file() => {}
        _ => return Ok(unavailable("failed")),
    }
    let shown = SyncTex::load(&build::kept_synctex(req.keep_dir));
    let again = SyncTex::load(&out.join(format!("{}.synctex.gz", pass.stem)));
    let (Ok(shown), Ok(again)) = (shown, again) else {
        return Ok(unavailable("failed"));
    };
    if !shown.same_geometry(&again) {
        return Ok(unavailable("differs"));
    }
    let side = out.join(format!("{}.litcbox", pass.stem));
    let floats = match side.symlink_metadata() {
        Ok(m) if m.is_file() && m.len() <= records::MAX_BYTES => {
            records::parse(req.root, &String::from_utf8_lossy(&std::fs::read(side)?))
        }
        _ => return Ok(unavailable("failed")),
    };
    Ok(LayoutMap {
        floats,
        ..LayoutMap::default()
    })
}
