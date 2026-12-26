//! Locating TeX tools on PATH and in the usual distribution directories.
use crate::types::{Tool, Toolchain};
use std::path::PathBuf;
use std::time::Duration;

pub const TOOLS: [&str; 9] = [
    "latexmk",
    "pdflatex",
    "xelatex",
    "lualatex",
    "bibtex",
    "biber",
    "makeindex",
    "tectonic",
    "synctex",
];

/// Expands one `*` directory level per occurrence.
fn expand(pattern: PathBuf) -> Vec<PathBuf> {
    let mut found = vec![PathBuf::new()];
    for part in pattern.components() {
        if part.as_os_str() == "*" {
            found = found
                .into_iter()
                .flat_map(|base| {
                    let mut dirs: Vec<PathBuf> = std::fs::read_dir(&base)
                        .into_iter()
                        .flatten()
                        .flatten()
                        .map(|e| e.path())
                        .collect();
                    // Newest yearly release first.
                    dirs.sort_by(|a, b| b.cmp(a));
                    dirs
                })
                .collect();
        } else {
            for base in &mut found {
                base.push(part);
            }
        }
    }
    found
}

/// The folder the user chose, looked in before everything else.
static CHOSEN: std::sync::RwLock<Option<PathBuf>> = std::sync::RwLock::new(None);

pub fn choose(dir: Option<PathBuf>) {
    *CHOSEN.write().unwrap_or_else(|e| e.into_inner()) = dir;
}

fn chosen() -> Option<PathBuf> {
    CHOSEN.read().unwrap_or_else(|e| e.into_inner()).clone()
}

fn executable(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

/// The folder of the TeX programs in or below `dir`, which may be that folder
/// itself or the root of an installation.
pub fn engine_dir(dir: &std::path::Path) -> Option<PathBuf> {
    let below = [
        "",
        "bin/windows",
        "bin/win32",
        "miktex/bin/x64",
        "bin/*",
        "*/bin/*",
    ];
    below
        .iter()
        .flat_map(|sub| expand(dir.join(sub)))
        .find(|d| {
            ["pdflatex", "xelatex", "lualatex", "tectonic"]
                .iter()
                .any(|e| d.join(executable(e)).is_file())
        })
}

/// The chosen folder, then absolute PATH entries (relative ones could resolve
/// inside a project), then well-known TeX locations.
pub fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = chosen().into_iter().collect();
    dirs.extend(
        std::env::var_os("PATH")
            .iter()
            .flat_map(std::env::split_paths)
            .filter(|d| d.is_absolute()),
    );
    let mut patterns = Vec::new();
    if cfg!(windows) {
        patterns.push(PathBuf::from("C:\\texlive\\*\\bin\\windows"));
        patterns.push(PathBuf::from("C:\\texlive\\*\\bin\\win32"));
        patterns.push(PathBuf::from("C:\\Program Files\\MiKTeX\\miktex\\bin\\x64"));
        // latexmk needs Perl, and a PATH changed by its installer is not seen until a restart
        patterns.push(PathBuf::from("C:\\Strawberry\\perl\\bin"));
        if let Some(local) = dirs::data_local_dir() {
            patterns.push(
                local
                    .join("Programs")
                    .join("MiKTeX")
                    .join("miktex")
                    .join("bin")
                    .join("x64"),
            );
        }
        if let Some(roaming) = dirs::data_dir() {
            patterns.push(roaming.join("TinyTeX").join("bin").join("*"));
        }
    } else {
        patterns.push("/Library/TeX/texbin".into());
        patterns.push("/usr/local/texlive/*/bin/*".into());
        patterns.push("/opt/homebrew/bin".into());
        if let Some(home) = dirs::home_dir() {
            patterns.push(home.join(".TinyTeX/bin/*"));
            patterns.push(home.join("Library/TinyTeX/bin/*"));
            patterns.push(home.join("texlive/*/bin/*"));
            patterns.push(home.join(".cargo/bin"));
        }
    }
    dirs.extend(patterns.into_iter().flat_map(expand));
    dirs
}

pub fn find(name: &str) -> Option<PathBuf> {
    let file = executable(name);
    search_dirs()
        .into_iter()
        .map(|d| d.join(&file))
        .find(|p| p.is_file())
}

fn version(path: &std::path::Path) -> Option<String> {
    let mut command = std::process::Command::new(path);
    command.arg("--version");
    let cancel = std::sync::atomic::AtomicBool::new(false);
    let out = crate::process::run(command, Duration::from_secs(20), &cancel, &|_| {}).ok()?;
    out.output
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(str::to_string)
}

pub fn detect() -> Toolchain {
    let tools: Vec<Tool> = std::thread::scope(|scope| {
        let handles: Vec<_> = TOOLS
            .iter()
            .map(|name| {
                scope.spawn(move || {
                    let path = find(name);
                    Tool {
                        name: name.to_string(),
                        version: path.as_deref().and_then(version),
                        path: path.map(|p| p.to_string_lossy().into_owned()),
                    }
                })
            })
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    let versions: String = tools.iter().filter_map(|t| t.version.as_deref()).collect();
    let distribution = ["MiKTeX", "TeX Live"]
        .iter()
        .find(|d| versions.contains(*d))
        .map(|d| {
            let year = versions.split("TeX Live ").nth(1).and_then(|r| r.get(..4));
            match (*d, year) {
                ("TeX Live", Some(y)) if y.chars().all(|c| c.is_ascii_digit()) => {
                    format!("{d} {y}")
                }
                _ => d.to_string(),
            }
        });
    Toolchain {
        tools,
        distribution,
        chosen: chosen().map(|d| d.to_string_lossy().into_owned()),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn finds_the_programs_below_a_chosen_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let bin = tmp.path().join("2031").join("bin").join("windows");
        std::fs::create_dir_all(&bin).unwrap();
        assert_eq!(super::engine_dir(tmp.path()), None);
        std::fs::write(bin.join(super::executable("pdflatex")), "").unwrap();
        for chosen in [
            bin.clone(),
            tmp.path().join("2031"),
            tmp.path().to_path_buf(),
        ] {
            assert_eq!(super::engine_dir(&chosen), Some(bin.clone()), "{chosen:?}");
        }
    }
}
