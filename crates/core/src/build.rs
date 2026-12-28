//! Compilation with latexmk, a manual pass loop, or tectonic.
use crate::error::{Code, CoreError, Result};
use crate::fsops::{atomic_write, hash, unique_id, walk};
use crate::outputs::{files_below, Outputs};
use crate::process::{self, End};
use crate::types::*;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime};

const MAX_PASSES: usize = 5;

/// Where the content of an untrusted project came from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ownership {
    /// Opened, imported or cloned.
    Elsewhere,
    /// Started in Litcius and holding only what was written here.
    Own,
    /// Started in Litcius, but these files were not written here.
    Changed(Vec<String>),
}

pub struct BuildRequest<'a> {
    pub root: &'a Path,
    pub config: &'a BuildConfig,
    pub trusted: bool,
    /// Lets an untrusted project use what cannot be confined. See `refusal`.
    pub own: Ownership,
    /// Where the last successful output is kept, outside the project.
    pub keep_dir: &'a Path,
    pub build_id: String,
    pub cancel: &'a AtomicBool,
    pub on_output: &'a dyn Fn(&str),
}

pub fn new_build_id() -> String {
    format!("b-{}", unique_id())
}

pub fn kept_pdf(keep_dir: &Path) -> PathBuf {
    keep_dir.join("last.pdf")
}

pub fn kept_synctex(keep_dir: &Path) -> PathBuf {
    keep_dir.join("last.synctex.gz")
}

/// Names the document of the kept PDF when it is not the main one.
fn kept_document_file(keep_dir: &Path) -> PathBuf {
    keep_dir.join("last.document")
}

pub fn kept_document(keep_dir: &Path) -> Option<String> {
    std::fs::read_to_string(kept_document_file(keep_dir)).ok()
}

pub fn keep_document(keep_dir: &Path, document: Option<&str>) -> Result<()> {
    match document {
        Some(name) => atomic_write(&kept_document_file(keep_dir), name.as_bytes()),
        None => match std::fs::remove_file(kept_document_file(keep_dir)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        },
    }
}

/// A result for a build that was superseded before it started.
pub fn cancelled(build_id: String, keep_dir: &Path) -> BuildResult {
    let pdf = std::fs::read(kept_pdf(keep_dir)).ok();
    BuildResult {
        build_id,
        status: BuildStatus::Cancelled,
        duration_ms: 0,
        pdf_available: pdf.is_some(),
        pdf_rev: pdf.map(|b| hash(&b)),
        diagnostics: Vec::new(),
        log: String::new(),
        command: String::new(),
        pdf_path: None,
        document: None,
    }
}

fn require(name: &str) -> Result<PathBuf> {
    crate::toolchain::find(name)
        .ok_or_else(|| CoreError::new(Code::ToolMissing, format!("{name} was not found")))
}

fn root_document(root: &Path, config: &BuildConfig) -> Result<String> {
    // Looked at again if it is not there: it may be in the middle of a save.
    let there = |doc: &String| crate::paths::resolve(root, doc).is_ok_and(|p| p.is_file());
    let absent = match &config.root_document {
        Some(doc) => !there(doc),
        None => crate::rootdoc::candidates(root, None).is_empty(),
    };
    if absent {
        std::thread::sleep(Duration::from_millis(100));
    }
    let chosen = match &config.root_document {
        Some(doc) if crate::paths::resolve(root, doc).is_ok_and(|p| p.is_file()) => doc.clone(),
        _ => crate::rootdoc::candidates(root, None)
            .into_iter()
            .next()
            .ok_or_else(|| {
                CoreError::invalid_input("no root document: no file contains \\documentclass")
            })?,
    };
    if !crate::config::shell_safe(&chosen) {
        return Err(CoreError::invalid_input(format!(
            "rename {chosen:?}: characters such as $ ` \" \\ # % are not allowed in the root file"
        )));
    }
    Ok(chosen)
}

/// TeX follows links, so an untrusted project may not contain any that leave it.
fn check_links(root: &Path, config: &BuildConfig) -> Result<()> {
    // Links in Litcius' own build directory are removed by `prepare` instead.
    let own = crate::config::is_private_build_dir(&config.build_dir)
        .then(|| root.join(&config.build_dir));
    let links = crate::fsops::escaping_links(root, own.as_deref(), 5)?;
    if links.is_empty() {
        return Ok(());
    }
    Err(CoreError::new(
        Code::NotTrusted,
        format!(
            "links pointing outside the project ({}); remove them or trust this project",
            links.join(", ")
        ),
    )
    .with_detail(serde_json::json!({ "links": links })))
}

/// Creates the build directory, drops escaping links from Litcius' own one, and
/// mirrors source folders so `\include{dir/file}` can write its `.aux`.
fn prepare(root: &Path, config: &BuildConfig) -> Result<PathBuf> {
    let build = crate::paths::resolve(root, &config.build_dir)?;
    std::fs::create_dir_all(&build)?;
    let private = crate::config::is_private_build_dir(&config.build_dir);
    let mut stack: Vec<PathBuf> = private.then(|| build.clone()).into_iter().collect();
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir)?.flatten() {
            let kind = entry.file_type()?;
            if kind.is_dir() {
                stack.push(entry.path());
            } else if kind.is_symlink()
                && !dunce::canonicalize(entry.path()).is_ok_and(|t| t.starts_with(root))
            {
                // Windows removes directory links and junctions with `remove_dir`.
                std::fs::remove_file(entry.path())
                    .or_else(|_| std::fs::remove_dir(entry.path()))?;
            }
        }
    }
    for (_, rel) in walk(root, None) {
        if !rel.ends_with(".tex") {
            continue;
        }
        if let Some((dir, _)) = rel.rsplit_once('/') {
            if dir.split('/').any(|p| p.starts_with('.')) {
                continue;
            }
            // Folders with names unusable on some platform are simply not mirrored.
            if let Ok(target) = crate::paths::resolve(root, &format!("{}/{dir}", config.build_dir))
            {
                std::fs::create_dir_all(target)?;
            }
        }
    }
    Ok(build)
}

struct Runner<'a> {
    req: &'a BuildRequest<'a>,
    path_env: std::ffi::OsString,
    deadline: Instant,
    output: String,
    commands: Vec<String>,
}

impl Runner<'_> {
    fn run(
        &mut self,
        program: &Path,
        args: &[String],
        cwd: &Path,
        envs: &[(&str, String)],
    ) -> Result<End> {
        let mut command = Command::new(program);
        command
            .args(args)
            .current_dir(cwd)
            .env("PATH", &self.path_env);
        // TeX may only read and write inside the project and output directories.
        command.env("openin_any", "p").env("openout_any", "p");
        command
            .env("max_print_line", "10000")
            .env("error_line", "254")
            .env("half_error_line", "238");
        if cfg!(windows) {
            command.env("NoDefaultCurrentDirectoryInExePath", "1");
        }
        if !self.req.trusted {
            command.env("shell_escape", "f");
            // A project-local dvipdfmx.cfg can name external commands.
            command.env("XDVIPDFMXINPUTS", "$TEXMF/dvipdfmx//");
        }
        command.envs(envs.iter().map(|(k, v)| (*k, v.as_str())));
        let name = program.file_stem().unwrap_or_default().to_string_lossy();
        self.commands.push(format!("{name} {}", args.join(" ")));
        let left = self.deadline.saturating_duration_since(Instant::now());
        let outcome = process::run(command, left, self.req.cancel, self.req.on_output)?;
        self.output.push_str(&outcome.output);
        Ok(outcome.end)
    }
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn read_lossy(path: &Path) -> String {
    std::fs::read(path)
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or_default()
}

/// Hash of everything a further pass would read back.
fn aux_state(build: &Path) -> String {
    let mut all = Vec::new();
    for (path, rel) in walk(build, None) {
        if [".aux", ".toc", ".lof", ".lot", ".out", ".nav"]
            .iter()
            .any(|e| rel.ends_with(e))
        {
            all.extend(std::fs::read(path).unwrap_or_default());
        }
    }
    hash(&all)
}

/// Also through links, as Linux packages install the engines.
fn refusal(req: &BuildRequest, reason: &str, message: &str) -> CoreError {
    let detail = match &req.own {
        Ownership::Changed(files) => {
            serde_json::json!({ "reason": reason, "changed": files })
        }
        _ => serde_json::json!({ "reason": reason }),
    };
    CoreError::new(Code::NotTrusted, message).with_detail(detail)
}

/// The SyncTeX data with the file names Windows' TeX damaged put back.
fn with_real_names(compressed: Vec<u8>, recorder: &str, root: &Path) -> Vec<u8> {
    use std::io::{Read as _, Write as _};
    if !cfg!(windows) {
        return compressed;
    }
    let mut plain = Vec::new();
    let read = flate2::read::GzDecoder::new(&compressed[..])
        .take(256 << 20)
        .read_to_end(&mut plain);
    let restored = read.ok().and_then(|_| {
        crate::synctex_names::restore(
            &plain,
            recorder,
            &root.to_string_lossy(),
            &crate::synctex_names::system_encoding,
        )
    });
    let Some(restored) = restored else {
        return compressed;
    };
    let mut writer = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    match writer.write_all(&restored).and_then(|()| writer.finish()) {
        Ok(bytes) => bytes,
        Err(_) => compressed,
    }
}

/// Why `openin_any=p` cannot be relied on to keep a document from reading
/// files outside its folder, if it cannot. TeX Live 2026 ignores it on every
/// system (kpathsea `tex-file.c` returns "allowed" for every read), so an
/// installation is asked before it is believed. Windows is refused outright.
fn unconfined(engine: &Path, miktex: bool, trusted: bool) -> Option<(&'static str, &'static str)> {
    if miktex {
        Some((
            "miktex",
            "MiKTeX cannot stop a document from reading files outside the project; \
             trust this project or use TeX Live",
        ))
    } else if cfg!(windows) {
        Some((
            "unconfined",
            "On Windows TeX cannot be stopped from reading files outside the project; \
             trust this project to compile it",
        ))
    } else if !trusted && !refuses_outside_reads(engine) {
        Some((
            "unconfined",
            "This TeX installation does not stop a document from reading files outside \
             the project; trust this project to compile it",
        ))
    } else {
        None
    }
}

/// Asks the installation's own `kpsewhich` what TeX would let a document read.
/// No answer counts as no protection.
fn refuses_outside_reads(engine: &Path) -> bool {
    let beside = engine.with_file_name("kpsewhich");
    let Some(kpsewhich) = Some(beside)
        .filter(|p| p.is_file())
        .or_else(|| crate::toolchain::find("kpsewhich"))
    else {
        return false;
    };
    let allows = |name: &str| {
        std::process::Command::new(&kpsewhich)
            .arg(format!("-safe-in-name={name}"))
            .env("openin_any", "p")
            .stdin(std::process::Stdio::null())
            .output()
            .ok()
            .map(|out| out.status.success())
    };
    allows("chapter.tex") == Some(true)
        && allows("../outside.tex") == Some(false)
        && allows("/outside.tex") == Some(false)
}

fn is_miktex(engine: &Path) -> bool {
    let named = |p: &Path| p.to_string_lossy().to_lowercase().contains("miktex");
    named(engine) || dunce::canonicalize(engine).is_ok_and(|p| named(&p))
}

fn perl_missing(output: &str) -> bool {
    let text = output.to_lowercase();
    text.contains("perl")
        && [
            "script engine",
            "could not find",
            "not recognized",
            "not found",
        ]
        .iter()
        .any(|m| text.contains(m))
}

fn note(message: &str, hint: &str) -> Diagnostic {
    Diagnostic {
        severity: Severity::Info,
        message: message.into(),
        file: None,
        line: None,
        source: Source::Engine,
        hint: Some(hint.into()),
        context: None,
    }
}

fn has_latexmkrc(root: &Path) -> bool {
    ["latexmkrc", ".latexmkrc"]
        .iter()
        .any(|name| root.join(name).is_file())
}

/// Engine passes plus bibliography and index tools, for use without latexmk.
fn manual(
    runner: &mut Runner,
    engine: &Path,
    args: &[String],
    build: &Path,
    stem: &str,
) -> Result<(End, bool)> {
    let root = runner.req.root;
    let depth = crate::paths::to_relative(root, build).map_or(1, |r| r.split('/').count());
    let up = vec![".."; depth].join("/");
    let search = format!("{up}{}", if cfg!(windows) { ";" } else { ":" });
    let mut previous = aux_state(build);
    let _ = std::fs::remove_file(build.join(format!("{stem}.bcf")));
    let mut tool_failed = false;
    let mut end = End::Exited(true);
    for pass in 0..MAX_PASSES {
        end = runner.run(engine, args, root, &[])?;
        if end != End::Exited(true) {
            break;
        }
        let mut again = false;
        if pass == 0 {
            let uses_bibtex = walk(build, None)
                .iter()
                .any(|(p, r)| r.ends_with(".aux") && read_lossy(p).contains("\\bibdata"));
            let wants_biber = build.join(format!("{stem}.bcf")).is_file();
            if wants_biber && !runner.req.trusted && runner.req.own != Ownership::Own {
                return Ok((end, true));
            }
            let tool = if wants_biber {
                let mut a = if runner.req.trusted {
                    vec![]
                } else {
                    strings(&["--noconf"])
                };
                let relative = crate::paths::to_relative(root, build).unwrap_or_default();
                a.push(format!("--input-directory={relative}"));
                a.push(format!("--output-directory={relative}"));
                a.push(stem.to_string());
                Some(("biber", a, root.to_path_buf(), Vec::new()))
            } else if uses_bibtex {
                let envs = vec![("BIBINPUTS", search.clone()), ("BSTINPUTS", search.clone())];
                Some(("bibtex", vec![stem.to_string()], build.to_path_buf(), envs))
            } else {
                None
            };
            if let Some((name, a, cwd, envs)) = tool {
                let tool_end = runner.run(&require(name)?, &a, &cwd, &envs)?;
                if matches!(tool_end, End::Cancelled | End::TimedOut) {
                    return Ok((tool_end, false));
                }
                // BibTeX exits 1 for mere warnings; its log tells errors apart.
                tool_failed = crate::logparse::parse_blg(
                    &read_lossy(&build.join(format!("{stem}.blg"))),
                    root,
                )
                .iter()
                .any(|d| d.severity == Severity::Error);
                again = true;
            }
            let idx = format!("{stem}.idx");
            if std::fs::metadata(build.join(&idx)).is_ok_and(|m| m.len() > 0) {
                let index_end = runner.run(&require("makeindex")?, &[idx], build, &[])?;
                if matches!(index_end, End::Cancelled | End::TimedOut) {
                    return Ok((index_end, false));
                }
                again = true;
            }
        }
        let log = read_lossy(&build.join(format!("{stem}.log")));
        let state = aux_state(build);
        again |= state != previous
            || [
                "Rerun to get",
                "rerun LaTeX",
                "Please rerun",
                "Please (re)run",
            ]
            .iter()
            .any(|m| log.contains(m));
        previous = state;
        if !again {
            break;
        }
    }
    Ok((end, tool_failed))
}

/// Removes compiler output with one of `extensions`; other files are never touched.
fn remove_intermediates(root: &Path, outputs: &BTreeSet<String>, extensions: &[&str]) {
    for rel in outputs {
        if extensions.iter().any(|e| rel.ends_with(&format!(".{e}"))) {
            if let Ok(path) = crate::paths::resolve_entry(root, rel) {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}

/// Deletes build output: Litcius' own directory wholesale, otherwise only the
/// files a compiler was seen to create.
pub fn clean(root: &Path, config: &BuildConfig, generated: &BTreeSet<String>) -> Result<()> {
    if crate::config::is_private_build_dir(&config.build_dir) {
        let build = crate::paths::resolve(root, &config.build_dir)?;
        if build.is_dir() {
            std::fs::remove_dir_all(build)?;
        }
    }
    for rel in generated {
        let path = crate::paths::resolve_entry(root, rel)?;
        if path.symlink_metadata().is_ok_and(|m| m.is_file()) {
            std::fs::remove_file(path)?;
        }
    }
    Ok(())
}

/// Builds, and builds once more if a file was missing only while it was being
/// replaced: on Windows a save takes it away for a moment, ours or another
/// program's, and saves do not wait for a build.
pub fn run(req: &BuildRequest) -> Result<BuildResult> {
    let began = SystemTime::now();
    let result = run_once(req)?;
    let finished = matches!(result.status, BuildStatus::Success | BuildStatus::Failed);
    if finished && !req.cancel.load(Ordering::SeqCst) && was_being_replaced(req, &result, began) {
        // Or latexmk would think that nothing changed.
        let stem = result_stem(req)?;
        let build = crate::paths::resolve(req.root, &req.config.build_dir)?;
        let _ = std::fs::remove_file(build.join(format!("{stem}.fdb_latexmk")));
        return run_once(req);
    }
    Ok(result)
}

fn result_stem(req: &BuildRequest) -> Result<String> {
    let document = root_document(req.root, req.config)?;
    Ok(Path::new(&document)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default())
}

/// Whether the build names, as missing, a file of the project that is there
/// and was written since the build began.
fn was_being_replaced(req: &BuildRequest, result: &BuildResult, began: SystemTime) -> bool {
    // Clocks and file time stamps are not exact to each other.
    let since = began - Duration::from_secs(2);
    let written = |name: &str| {
        let Some(rel) = crate::paths::normalize_tool_path(req.root, name) else {
            return false;
        };
        // LaTeX leaves the extension out of some of these messages.
        ["", ".tex", ".bib", ".pdf", ".png", ".jpg"]
            .iter()
            .any(|ext| {
                std::fs::metadata(req.root.join(format!("{rel}{ext}")))
                    .is_ok_and(|m| m.is_file() && m.modified().is_ok_and(|t| t >= since))
            })
    };
    result
        .diagnostics
        .iter()
        .map(|d| d.message.as_str())
        .chain([result.log.as_str()])
        .flat_map(missing_names)
        .any(written)
}

/// The names that TeX, LaTeX or BibTeX say they could not find.
fn missing_names(text: &str) -> impl Iterator<Item = &str> {
    text.lines().filter_map(|line| {
        let quoted = |after: &str| line.split_once(after)?.1.split_once('\'');
        if let Some((name, rest)) = quoted("File `") {
            return rest.starts_with(" not found").then_some(name);
        }
        if let Some((name, _)) = quoted("I can't find file `") {
            return Some(name);
        }
        if let Some(rest) = line.strip_prefix("I couldn't open database file ") {
            return Some(rest.trim_end());
        }
        line.strip_prefix("No file ")?.trim_end().strip_suffix('.')
    })
}

fn run_once(req: &BuildRequest) -> Result<BuildResult> {
    let started = Instant::now();
    let root = req.root;
    let config = req.config;
    if !req.trusted {
        check_links(root, config)?;
    }
    let mut outputs = Outputs::load(req.keep_dir);
    outputs.check(root, &config.build_dir)?;
    let document = root_document(root, config)?;
    let engine = crate::rootdoc::program_of(&crate::paths::resolve(root, &document)?)
        .unwrap_or(config.engine);
    if !req.trusted && matches!(engine, Engine::Lualatex | Engine::Tectonic) {
        return Err(CoreError::new(
            Code::NotTrusted,
            format!(
                "{} can access your files; trust this project to use it",
                engine.name()
            ),
        ));
    }
    let engine_path = require(engine.name())?;
    let miktex = is_miktex(&engine_path);
    let private = crate::config::is_private_build_dir(&config.build_dir);
    let vouched = req.trusted || req.own == Ownership::Own;
    let unconfined = unconfined(&engine_path, miktex, req.trusted);
    if let Some((reason, message)) = unconfined {
        // A build folder outside Litcius' own could hold anything.
        if !vouched || !(req.trusted || private) {
            return Err(refusal(req, reason, message));
        }
        if !req.trusted {
            // Nothing that another program left there is read.
            let build = crate::paths::resolve(root, &config.build_dir)?;
            if build.is_dir() {
                std::fs::remove_dir_all(build)?;
            }
        }
    }
    let build = prepare(root, config)?;
    // Whatever is already there is not ours, so only new files count as output.
    let before = if private {
        BTreeSet::new()
    } else {
        files_below(root, &build)
    };
    outputs.claim(&config.build_dir);
    outputs.save(req.keep_dir)?;
    let stem = Path::new(&document)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();

    // Biber must only ever see a control file that this run wrote, and latexmk
    // must not think that the one it remembers is still there.
    let bcf = build.join(format!("{stem}.bcf"));
    if !req.trusted && bcf.symlink_metadata().is_ok() {
        std::fs::remove_file(&bcf)?;
        let _ = std::fs::remove_file(build.join(format!("{stem}.fdb_latexmk")));
    }

    let mut path_dirs: Vec<PathBuf> = engine_path
        .parent()
        .map(Path::to_path_buf)
        .into_iter()
        .collect();
    path_dirs.extend(crate::toolchain::search_dirs());
    let mut runner = Runner {
        req,
        path_env: std::env::join_paths(path_dirs)
            .map_err(|e| CoreError::invalid_input(format!("unusable PATH: {e}")))?,
        deadline: started + Duration::from_secs(config.timeout_secs),
        output: String::new(),
        commands: Vec::new(),
    };
    let extra = if req.trusted {
        config.extra_args.clone()
    } else {
        Vec::new()
    };
    let escape = if req.trusted && config.shell_escape {
        "-shell-escape"
    } else {
        "-no-shell-escape"
    };
    let target = format!("./{document}");
    let out_dir = &config.build_dir;
    let mut common = strings(&["-synctex=1", "-interaction=nonstopmode", "-file-line-error"]);
    // Says which files were read, under their real names (see `synctex_names`).
    if cfg!(windows) && engine != Engine::Tectonic {
        common.push("-recorder".into());
    }

    // latexmk on Windows names the folder in full to BibTeX, which cannot open a
    // path outside the system code page, and loses track of such file names. The
    // pass loop below only uses relative paths. A trusted latexmkrc still wins.
    let unfit_for_latexmk = cfg!(windows)
        && !(req.trusted && has_latexmkrc(root))
        && (!root.to_string_lossy().is_ascii()
            || walk(root, None).iter().any(|(_, rel)| !rel.is_ascii()));
    let latexmk = if config.use_latexmk && engine != Engine::Tectonic && !unfit_for_latexmk {
        crate::toolchain::find("latexmk")
    } else {
        None
    };
    let mut fallback = false;
    let (end, tool_failed) = if engine == Engine::Tectonic {
        let mut args = strings(&[
            "--synctex",
            "--keep-logs",
            "--keep-intermediates",
            "--outdir",
        ]);
        args.push(out_dir.clone());
        if escape == "-shell-escape" {
            args.extend(strings(&["-Z", "shell-escape"]));
        }
        args.extend(extra);
        args.push(target);
        (runner.run(&engine_path, &args, root, &[])?, false)
    } else {
        let mut ran = None;
        if let Some(latexmk) = latexmk {
            // -norc must come first so no latexmkrc (Perl code) is ever read.
            let mut args = if req.trusted {
                Vec::new()
            } else {
                strings(&["-norc"])
            };
            let (mode, variable) = match engine {
                Engine::Xelatex => ("-xelatex", "xelatex"),
                Engine::Lualatex => ("-lualatex", "lualatex"),
                _ => ("-pdf", "pdflatex"),
            };
            args.push(mode.to_string());
            args.extend(common.clone());
            args.push(format!("-{variable}={variable} {escape} %O %S"));
            args.push(format!("-outdir={out_dir}"));
            if !req.trusted && vouched {
                args.extend(strings(&["-e", "$biber=q/biber --noconf %O %S/"]));
            } else if !vouched {
                // Biber runs Perl code that the document gives it.
                args.extend(strings(&[
                    "-e",
                    "$biber=q/internal litcius_no_biber/; sub litcius_no_biber { return 1 }",
                ]));
            }
            args.extend(extra.clone());
            args.push(target.clone());
            let end = runner.run(&latexmk, &args, root, &[])?;
            // MiKTeX ships latexmk without the Perl it is written in.
            if end == End::Exited(true) || !perl_missing(&runner.output) {
                ran = Some((end, false));
            } else {
                fallback = true;
            }
        }
        match ran {
            Some(result) => result,
            None => {
                common.push(escape.to_string());
                common.push(format!("-output-directory={out_dir}"));
                common.extend(extra);
                common.push(target);
                let _ = std::fs::remove_file(build.join(format!("{stem}.log")));
                manual(&mut runner, &engine_path, &common, &build, &stem)?
            }
        }
    };

    let pdf = build.join(format!("{stem}.pdf"));
    let status = match end {
        End::Cancelled => BuildStatus::Cancelled,
        End::TimedOut => BuildStatus::Timeout,
        End::Exited(true) if !tool_failed && pdf.is_file() => BuildStatus::Success,
        End::Exited(_) => BuildStatus::Failed,
    };

    let mut log = read_lossy(&build.join(format!("{stem}.log")));
    let mut diagnostics = crate::logparse::parse_tex(&log, root, Some(&document));
    // Only consult the bibliography log if this document still uses one.
    if log.contains("biblatex")
        || read_lossy(&build.join(format!("{stem}.aux"))).contains("\\bibdata")
    {
        let blg = read_lossy(&build.join(format!("{stem}.blg")));
        diagnostics.extend(crate::logparse::parse_blg(&blg, root));
    }
    if status == BuildStatus::Failed && runner.output.contains("I can't find the format file") {
        diagnostics.insert(
            0,
            Diagnostic {
                severity: Severity::Error,
                message: "The TeX installation is missing a format file and could not make it"
                    .into(),
                file: None,
                line: None,
                source: Source::Engine,
                hint: Some(
                    "Run \"fmtutil-sys --all\" (TeX Live), or repair the installation.".into(),
                ),
                context: None,
            },
        );
    }
    if status == BuildStatus::Failed && !diagnostics.iter().any(|d| d.severity == Severity::Error) {
        let tail: Vec<&str> = runner
            .output
            .lines()
            .rev()
            .filter(|l| !l.trim().is_empty())
            .take(8)
            .collect();
        diagnostics.insert(
            0,
            Diagnostic {
                severity: Severity::Error,
                message: "The compiler failed without reporting a LaTeX error".into(),
                file: None,
                line: None,
                source: Source::Engine,
                hint: Some("See the build log for details.".into()),
                context: Some(tail.into_iter().rev().collect::<Vec<_>>().join("\n")),
            },
        );
        log = format!("{}\n{log}", runner.output);
    }
    if status == BuildStatus::Timeout {
        diagnostics.insert(
            0,
            Diagnostic {
                severity: Severity::Error,
                message: format!("Compilation exceeded {} seconds", config.timeout_secs),
                file: None,
                line: None,
                source: Source::Engine,
                hint: Some(
                    "Look for an infinite loop or raise the timeout. MiKTeX may be waiting to install a package."
                        .into(),
                ),
                context: None,
            },
        );
    }
    if log.is_empty() {
        log = runner.output.clone();
    }
    if fallback {
        diagnostics.push(note(
            "latexmk could not run because Perl is not installed; Litcius ran the compiler passes itself",
            "Install Strawberry Perl if you want latexmk.",
        ));
    }
    if !req.trusted && unconfined.is_some() {
        diagnostics.push(note(
            "This TeX installation may not stop a document from reading files outside the project",
            "Compile only documents you trust.",
        ));
    }

    let mut produced = files_below(root, &build);
    if !private {
        produced.retain(|f| !before.contains(f));
        outputs.files.append(&mut produced);
        outputs.files.retain(|f| root.join(f).is_file());
        outputs.save(req.keep_dir)?;
        produced = outputs.files.clone();
    }

    if !vouched && bcf.is_file() && matches!(end, End::Exited(_)) {
        // Or latexmk would remember the failed step after the project is trusted.
        let _ = std::fs::remove_file(build.join(format!("{stem}.fdb_latexmk")));
        return Err(refusal(
            req,
            "biber",
            "Biber runs code that a document can give it; trust this project to build \
             its bibliography",
        ));
    }

    match status {
        BuildStatus::Success => {
            std::fs::create_dir_all(req.keep_dir)?;
            atomic_write(&kept_pdf(req.keep_dir), &std::fs::read(&pdf)?)?;
            match std::fs::read(build.join(format!("{stem}.synctex.gz"))) {
                Ok(bytes) => {
                    let recorder = read_lossy(&build.join(format!("{stem}.fls")));
                    let bytes = with_real_names(bytes, &recorder, root);
                    atomic_write(&kept_synctex(req.keep_dir), &bytes)?
                }
                Err(_) => {
                    let _ = std::fs::remove_file(kept_synctex(req.keep_dir));
                }
            }
        }
        // Make latexmk run again even if no source changes.
        BuildStatus::Failed => remove_intermediates(root, &produced, &["fdb_latexmk"]),
        // A half-written .aux would break the next run.
        BuildStatus::Cancelled | BuildStatus::Timeout => remove_intermediates(
            root,
            &produced,
            &["fdb_latexmk", "aux", "toc", "out", "bcf"],
        ),
    }
    let kept = std::fs::read(kept_pdf(req.keep_dir)).ok();
    Ok(BuildResult {
        build_id: req.build_id.clone(),
        status,
        duration_ms: started.elapsed().as_millis() as u64,
        pdf_available: kept.is_some(),
        pdf_rev: kept.map(|b| hash(&b)),
        diagnostics,
        log,
        command: runner.commands.join("\n"),
        // collected component by component: one kind of separator on Windows
        pdf_path: (status == BuildStatus::Success).then(|| {
            pdf.components()
                .collect::<PathBuf>()
                .to_string_lossy()
                .into_owned()
        }),
        document: None,
    })
}

pub(crate) struct Pass {
    pub end: End,
    pub stem: String,
}

/// One engine run of the root document into `out_dir`, with `first` read
/// before it, under the rules of an untrusted build and never with shell
/// escape. `None` for Tectonic, which cannot take `first`.
pub(crate) fn single_pass(
    req: &BuildRequest,
    out_dir: &str,
    first: &str,
    options: &[&str],
) -> Result<Option<Pass>> {
    let (root, config) = (req.root, req.config);
    if !req.trusted {
        check_links(root, config)?;
    }
    let document = root_document(root, config)?;
    let engine = crate::rootdoc::program_of(&crate::paths::resolve(root, &document)?)
        .unwrap_or(config.engine);
    if engine == Engine::Tectonic {
        return Ok(None);
    }
    if !req.trusted && engine == Engine::Lualatex {
        return Err(refusal(req, "lua", "trust this project to use lualatex"));
    }
    let engine_path = require(engine.name())?;
    if let Some((reason, message)) = unconfined(&engine_path, is_miktex(&engine_path), req.trusted)
    {
        // as in `run`: the user's own project, with Litcius' own build folder
        let own =
            req.own == Ownership::Own && crate::config::is_private_build_dir(&config.build_dir);
        if !(req.trusted || own) {
            return Err(refusal(req, reason, message));
        }
    }
    let stem = Path::new(&document)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut path_dirs: Vec<PathBuf> = engine_path
        .parent()
        .map(Path::to_path_buf)
        .into_iter()
        .collect();
    path_dirs.extend(crate::toolchain::search_dirs());
    let mut runner = Runner {
        req,
        path_env: std::env::join_paths(path_dirs)
            .map_err(|e| CoreError::invalid_input(format!("unusable PATH: {e}")))?,
        deadline: Instant::now() + Duration::from_secs(config.timeout_secs),
        output: String::new(),
        commands: Vec::new(),
    };
    let mut args = strings(&[
        "-synctex=1",
        "-interaction=nonstopmode",
        "-file-line-error",
        "-no-shell-escape",
    ]);
    args.push(format!("-output-directory={out_dir}"));
    args.push(format!("-jobname={stem}"));
    args.extend(strings(options));
    // not the project's extra arguments: a later one would override these
    args.push(format!("\\input{{{first}}}\\input{{./{document}}}"));
    let end = runner.run(&engine_path, &args, root, &[])?;
    Ok(Some(Pass { end, stem }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_missing_perl_is_recognised() {
        for output in [
            "latexmk: The script engine could not be found.\nData: scriptEngine=\"perl\"",
            "MiKTeX could not find the script engine 'perl' which is required to execute 'latexmk'.",
            "'perl' is not recognized as an internal or external command",
        ] {
            assert!(super::perl_missing(output), "{output}");
        }
        assert!(!super::perl_missing(
            "Latexmk: applying rule 'pdflatex'... file not found"
        ));
    }
}

#[cfg(all(test, unix))]
mod confinement_tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt as _;

    /// A TeX whose `kpsewhich` runs `script`.
    fn refuses(script: &str) -> bool {
        let dir = tempfile::tempdir().unwrap();
        let kpsewhich = dir.path().join("kpsewhich");
        std::fs::write(&kpsewhich, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&kpsewhich, std::fs::Permissions::from_mode(0o755)).unwrap();
        refuses_outside_reads(&dir.path().join("pdflatex"))
    }

    #[test]
    fn an_installation_is_believed_only_if_it_refuses_outside_names() {
        assert!(refuses(
            "case \"$1\" in *=chapter.tex) exit 0;; esac; exit 1"
        ));
        // As TeX Live 2026 answers on Windows, and as a broken tool would.
        assert!(!refuses("exit 0"));
        assert!(!refuses("exit 1"));
    }
}
