//! Integration tests against a real TeX installation.
mod common;
use common::*;
use litcius_core::{BuildConfig, BuildResult, BuildStatus, Code, Engine, ProjectInfo, Severity};
use std::path::Path;
use std::time::{Duration, Instant};

const BASE: &[&str] = &["pdflatex", "latexmk"];

fn doc(body: &str) -> String {
    format!("\\documentclass{{article}}\n\\begin{{document}}\n{body}\n\\end{{document}}\n")
}

fn build(env: &Env, p: &ProjectInfo) -> BuildResult {
    env.core.build_run(&p.id, None).unwrap()
}

fn configure(env: &Env, p: &ProjectInfo, change: impl FnOnce(&mut BuildConfig)) {
    let mut config = p.config.clone();
    change(&mut config);
    env.core.project_set_config(&p.id, config).unwrap();
}

fn assert_success(r: &BuildResult) {
    assert_eq!(
        r.status,
        BuildStatus::Success,
        "{:#?}\n{}",
        r.diagnostics,
        r.log
    );
    assert!(r.pdf_available && r.pdf_rev.is_some());
    assert!(
        r.diagnostics.iter().all(|d| d.severity != Severity::Error),
        "{:#?}",
        r.diagnostics
    );
}

fn no_undefined(r: &BuildResult) {
    assert!(
        !r.diagnostics
            .iter()
            .any(|d| d.message.contains("undefined")),
        "{:#?}",
        r.diagnostics
    );
}

fn overleaf(env: &Env) -> ProjectInfo {
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/projects/overleaf");
    let files: Vec<(String, Vec<u8>)> = litcius_core::fsops::walk(&fixture, None)
        .into_iter()
        .map(|(path, rel)| (format!("My Thesis/{rel}"), std::fs::read(path).unwrap()))
        .collect();
    let entries: Vec<(&str, &[u8])> = files
        .iter()
        .map(|(n, d)| (n.as_str(), d.as_slice()))
        .collect();
    zip(&env.root.join("o.zip"), &entries, &[]);
    let p = env
        .core
        .project_import_zip(&env.path("o.zip"), &env.path(""), "imported")
        .unwrap();
    // Its bibliography needs Biber.
    env.trust(&p.id);
    p
}

#[test]
fn every_template_compiles() {
    if !tex(&["pdflatex", "latexmk", "biber", "bibtex"]) {
        return;
    }
    let e = env();
    std::thread::scope(|scope| {
        for name in litcius_core::templates::NAMES {
            let e = &e;
            scope.spawn(move || {
                let p = e.core.project_create(&e.path(""), name, name).unwrap();
                let r = build(e, &p);
                assert_success(&r);
                no_undefined(&r);
            });
        }
    });
}

#[test]
fn imported_overleaf_project_compiles_and_synctex_round_trips() {
    if !tex(&["pdflatex", "latexmk", "biber"]) {
        return;
    }
    let e = env();
    let p = overleaf(&e);
    assert_eq!(p.root_candidates, ["main.tex"]);
    let r = build(&e, &p);
    assert_success(&r);
    no_undefined(&r);
    assert!(e
        .events
        .lock()
        .unwrap()
        .iter()
        .any(|v| v.name() == "buildOutput"));
    assert!(e.core.build_read_pdf(&p.id).unwrap().pdf.rev == r.pdf_rev.clone().unwrap());
    e.core
        .build_export_pdf(&p.id, &e.path("thesis.pdf"))
        .unwrap();
    assert!(std::fs::read(e.root.join("thesis.pdf"))
        .unwrap()
        .starts_with(b"%PDF"));

    for (file, line) in [
        ("chapters/method.tex", 3),
        ("chapters/method.tex", 11),
        ("chapters/introduction.tex", 3),
    ] {
        let rects = e.core.synctex_forward(&p.id, file, line).unwrap();
        let rect = rects
            .first()
            .unwrap_or_else(|| panic!("no rect for {file}:{line}"));
        assert!(
            rect.x > 50.0 && rect.y > 50.0 && rect.width > 20.0 && rect.height > 2.0,
            "{rect:?}"
        );
        let pos = e
            .core
            .synctex_inverse(
                &p.id,
                rect.page,
                rect.x + rect.width / 3.0,
                rect.y + rect.height / 2.0,
            )
            .unwrap()
            .unwrap();
        assert_eq!(pos.path, file);
        assert!(pos.line.abs_diff(line) <= 1, "{file}:{line} -> {pos:?}");
        if litcius_core::toolchain::find("synctex").is_some() {
            compare_with_cli(&p, file, line, rect);
        }
    }
    assert_eq!(e.core.synctex_inverse(&p.id, 99, 1.0, 1.0).unwrap(), None);

    // Cleaning removes output; sources stay.
    e.core.build_clean(&p.id).unwrap();
    assert!(!Path::new(&p.root).join(".litcius/build").exists());
    assert_eq!(
        e.core.build_read_pdf(&p.id).unwrap_err().code,
        Code::NotFound
    );
}

/// Our parser must agree with TeX's own `synctex` program.
fn compare_with_cli(p: &ProjectInfo, file: &str, line: u32, ours: &litcius_core::PdfRect) {
    let out = std::process::Command::new(litcius_core::toolchain::find("synctex").unwrap())
        .args(["view", "-i", &format!("{line}:1:{}/./{file}", p.root)])
        .args(["-o", &format!("{}/.litcius/build/main.pdf", p.root)])
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stdout);
    let values = |key: &str| -> Vec<f64> {
        text.lines()
            .filter_map(|l| l.strip_prefix(key)?.parse().ok())
            .collect()
    };
    let (pages, h, v) = (values("Page:"), values("h:"), values("v:"));
    assert!(!pages.is_empty(), "synctex view found nothing: {text}");
    // `h`/`v` are the box's left edge and baseline.
    let agrees = pages.iter().zip(h.iter().zip(&v)).any(|(page, (h, v))| {
        *page as u32 == ours.page
            && (h - ours.x).abs() < 1.0
            && *v >= ours.y - 1.0
            && *v <= ours.y + ours.height + 1.0
    });
    assert!(agrees, "{file}:{line} ours {ours:?}\n{text}");
}

#[test]
fn failed_build_reports_the_line_and_keeps_the_last_pdf() {
    if !tex(BASE) {
        return;
    }
    let e = env();
    let main = doc("Good.\n\\input{part}");
    let p = e.project("p", &[("main.tex", &main), ("part.tex", "fine\n")]);
    let good = build(&e, &p);
    assert_success(&good);
    e.edit(&p.id, "part.tex", "one\n\n\\nosuchcommand two\n");
    let bad = build(&e, &p);
    assert_eq!(bad.status, BuildStatus::Failed);
    assert_eq!(bad.pdf_rev, good.pdf_rev, "the successful PDF must survive");
    let d = bad
        .diagnostics
        .iter()
        .find(|d| d.severity == Severity::Error)
        .unwrap();
    assert_eq!(
        (d.file.as_deref(), d.line),
        (Some("part.tex"), Some(3)),
        "{d:?}"
    );
    assert!(d.message.contains("Undefined control sequence") && d.hint.is_some());
    assert!(d.context.as_deref().unwrap().contains("nosuchcommand"));
    // Unchanged sources fail again with the same diagnostics.
    assert_eq!(build(&e, &p).status, BuildStatus::Failed);
    e.edit(&p.id, "part.tex", "fixed\n");
    assert_success(&build(&e, &p));

    e.edit(&p.id, "part.tex", "\\usepackage{nothing}\n");
    assert_eq!(build(&e, &p).status, BuildStatus::Failed);
}

#[test]
fn manual_passes_resolve_bibliographies_and_indexes() {
    if !tex(&["pdflatex", "biber", "bibtex", "makeindex"]) {
        return;
    }
    let e = env();
    let p = overleaf(&e);
    configure(&e, &p, |c| c.use_latexmk = false);
    let r = build(&e, &p);
    assert_success(&r);
    no_undefined(&r);
    assert!(
        r.command.contains("biber") && !r.command.contains("latexmk"),
        "{}",
        r.command
    );

    let chapter = "See~\\cite{k}, Section~\\ref{s}.\\index{word}\n\\section{S}\\label{s}\n";
    let main = "\\documentclass{report}\n\\usepackage{makeidx}\\makeindex\n\\begin{document}\n\\include{ch/one}\n\
                \\bibliographystyle{plain}\n\\bibliography{refs}\n\\printindex\n\\end{document}\n";
    let bib = "@article{k,author={A B},title={T},journal={J},year={2000}}\n";
    let p = e.project(
        "b",
        &[
            ("main.tex", main),
            ("ch/one.tex", chapter),
            ("refs.bib", bib),
        ],
    );
    configure(&e, &p, |c| c.use_latexmk = false);
    let r = build(&e, &p);
    assert_success(&r);
    no_undefined(&r);
    assert!(
        r.command.contains("bibtex") && r.command.contains("makeindex"),
        "{}",
        r.command
    );
}

#[test]
fn xelatex_via_magic_comment_and_custom_build_dir() {
    if !tex(&["xelatex", "latexmk"]) {
        return;
    }
    let e = env();
    let main = format!("% !TEX program = xelatex\n{}", doc("Unicode: é"));
    let p = e.project("p", &[("main.tex", &main)]);
    configure(&e, &p, |c| c.build_dir = "out".into());
    // Where TeX is not confined, only Litcius' own build folder needs no trust.
    if cfg!(windows) {
        e.trust(&p.id);
    }
    let r = build(&e, &p);
    assert_success(&r);
    assert!(r.command.contains("-xelatex"), "{}", r.command);
    assert!(!e
        .core
        .synctex_forward(&p.id, "main.tex", 4)
        .unwrap()
        .is_empty());
    // A file the user adds there later is theirs; compiler output is not exported.
    let out = Path::new(&p.root).join("out");
    std::fs::write(out.join("keep.log"), "mine").unwrap();
    assert_success(&build(&e, &p));
    e.core.project_export_zip(&p.id, &e.path("e.zip")).unwrap();
    let file = std::fs::File::open(e.root.join("e.zip")).unwrap();
    let mut names: Vec<String> = zip::ZipArchive::new(file)
        .unwrap()
        .file_names()
        .map(String::from)
        .collect();
    names.sort();
    assert_eq!(names, ["main.tex", "out/keep.log"]);
    let snapshot = e.core.snapshot_create(&p.id, None).unwrap();
    let saved = e.core.snapshot_files(&p.id, &snapshot.id).unwrap();
    assert_eq!(saved, ["main.tex", "out/keep.log"]);
    e.core.build_clean(&p.id).unwrap();
    assert!(out.join("keep.log").exists());
    assert!(!out.join("main.aux").exists() && !out.join("main.pdf").exists());
}

#[test]
fn untrusted_projects_cannot_run_code_or_reach_outside() {
    if !tex(BASE) {
        return;
    }
    let e = env();
    let secret = e.path("secret.tex");
    std::fs::write(&secret, "\\typeout{TOPSECRET}\n").unwrap();
    // With forward slashes, or TeX reads the backslashes as commands.
    let secret = secret.replace('\\', "/");
    let read = format!("\\IfFileExists{{{secret}}}{{\\input{{{secret}}}}}{{blocked}}");
    let attempt = |read: &str| {
        format!(
            "\\immediate\\write18{{touch shell-ran}}\n{read}\n\
             \\newwrite\\f \\immediate\\openout\\f=../escaped.txt \\immediate\\write\\f{{x}}"
        )
    };
    let body = attempt(&read);
    let body = if cfg!(windows) {
        // Reads cannot be confined here, so a folder from elsewhere is not
        // compiled at all. The rest is checked on one started in Litcius.
        let outside = e.opened("elsewhere", &[("main.tex", &doc(&body))]);
        let refused = e.core.build_run(&outside.id, None).unwrap_err();
        assert_eq!(refused.code, Code::NotTrusted);
        assert_eq!(refused.detail.unwrap()["reason"], "unconfined");
        assert!(!Path::new(&outside.root).join(".litcius/build").exists());
        attempt("")
    } else {
        body
    };
    let p = e.project(
        "p",
        &[
            ("main.tex", &doc(&body)),
            (".latexmkrc", "system('touch rc-ran');\n"),
        ],
    );
    let ran = |name: &str| Path::new(&p.root).join(name).exists();
    configure(&e, &p, |c| {
        c.shell_escape = true;
        c.extra_args = vec!["-shell-escape".into()];
    });
    let r = build(&e, &p);
    assert_eq!(
        r.status,
        BuildStatus::Failed,
        "writing outside must fail: {}",
        r.log
    );
    assert!(!ran("shell-ran") && !ran("rc-ran"), "{}", r.command);
    assert!(!r.log.contains("TOPSECRET"), "read outside the project");
    assert!(!Path::new(&p.root).join(".litcius/escaped.txt").exists());
    assert!(
        r.diagnostics
            .iter()
            .any(|d| d.message.contains("can't write on file")),
        "{:#?}",
        r.diagnostics
    );
    assert!(
        r.command.contains("-norc") && !r.command.contains(" -shell-escape"),
        "{}",
        r.command
    );

    // The same project, trusted, does run: proof that the checks above are real.
    std::fs::write(
        Path::new(&p.root).join("main.tex"),
        doc("\\immediate\\write18{touch shell-ran}x"),
    )
    .unwrap();
    e.trust(&p.id);
    assert_success(&build(&e, &p));
    assert!(ran("shell-ran") && ran("rc-ran"));
}

#[test]
fn lualatex_and_hostile_names_are_refused() {
    let e = env();
    let p = e.project("p", &[("main.tex", &doc("x"))]);
    configure(&e, &p, |c| c.engine = Engine::Lualatex);
    assert_eq!(
        e.core.build_run(&p.id, None).unwrap_err().code,
        Code::NotTrusted
    );
    let p = e.project("q", &[("a$(touch pwned).tex", &doc("x"))]);
    assert_eq!(
        e.core.build_run(&p.id, None).unwrap_err().code,
        Code::InvalidInput
    );
}

/// Processes whose working directory is inside `root` (Linux only).
fn processes_in(root: &str) -> usize {
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return 0;
    };
    entries
        .flatten()
        .filter(|p| std::fs::read_link(p.path().join("cwd")).is_ok_and(|c| c.starts_with(root)))
        .count()
}

fn wait_for(mut condition: impl FnMut() -> bool) {
    let start = Instant::now();
    while !condition() {
        assert!(
            start.elapsed() < Duration::from_secs(20),
            "condition not reached"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn timeout_and_cancel_kill_the_whole_process_tree() {
    if !tex(BASE) {
        return;
    }
    let e = env();
    let endless = doc("x\\loop\\iftrue\\repeat");
    let p = e.project("p", &[("main.tex", &endless)]);
    configure(&e, &p, |c| c.timeout_secs = 2);
    let r = build(&e, &p);
    assert_eq!(r.status, BuildStatus::Timeout, "{}", r.log);
    assert!(r.duration_ms < 15_000);
    wait_for(|| processes_in(&p.root) == 0);

    configure(&e, &p, |c| c.timeout_secs = 60);
    std::thread::scope(|scope| {
        let first = scope.spawn(|| build(&e, &p));
        // latexmk and its pdflatex child.
        wait_for(|| processes_in(&p.root) >= 2 || !cfg!(target_os = "linux"));
        std::thread::sleep(Duration::from_millis(100));
        // A new run cancels the previous one.
        let second = scope.spawn(|| build(&e, &p));
        assert_eq!(first.join().unwrap().status, BuildStatus::Cancelled);
        wait_for(|| processes_in(&p.root) >= 2 || !cfg!(target_os = "linux"));
        std::thread::sleep(Duration::from_millis(100));
        e.core.build_cancel(&p.id).unwrap();
        assert_eq!(second.join().unwrap().status, BuildStatus::Cancelled);
    });
    wait_for(|| processes_in(&p.root) == 0);
}

#[test]
fn toolchain_is_detected() {
    if !tex(BASE) {
        return;
    }
    let chain = env()
        .call("toolchainDetect", serde_json::json!({}))
        .unwrap();
    let pdflatex = chain["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "pdflatex")
        .unwrap();
    assert!(pdflatex["path"].is_string() && pdflatex["version"].is_string());
    assert!(chain["distribution"].is_string());
}

#[test]
fn spaced_names_and_trusted_lualatex_compile() {
    if !tex(BASE) {
        return;
    }
    let e = env();
    let p = e.project("my project", &[("my paper.tex", &doc("x"))]);
    assert_success(&build(&e, &p));
    assert!(!e
        .core
        .synctex_forward(&p.id, "my paper.tex", 3)
        .unwrap()
        .is_empty());
    if tex(&["lualatex"]) {
        configure(&e, &p, |c| c.engine = Engine::Lualatex);
        e.trust(&p.id);
        assert_success(&build(&e, &p));
    }
}

/// Diagnostics parsed from logs produced by the installed TeX, not from fixtures.
#[test]
fn real_logs_give_file_line_and_hint() {
    if !tex(BASE) {
        return;
    }
    // (name, chapter body, message, line, hint fragment)
    let cases = [
        ("math", "a\n\nx_1 y\n", "Missing $", 3, "math"),
        (
            "package",
            "\\input{doesnotexist.sty}\n",
            "doesnotexist.sty",
            1,
            "package",
        ),
        (
            "env",
            "\\begin{itemise}\n\\end{itemise}\n",
            "itemise undefined",
            1,
            "environment",
        ),
        (
            "figure",
            "a\n\\includegraphics{nofigure}\n",
            "nofigure",
            2,
            "file name",
        ),
        (
            "runaway",
            "a\n\\textbf{open\n\nb\n",
            "File ended while scanning",
            0,
            "}",
        ),
        (
            "unclosed",
            "\\begin{itemize}\n\\item a\n",
            "ended by",
            0,
            "\\begin",
        ),
        ("ref", "a\n\n\\ref{gone}\n", "Reference `gone'", 3, "label"),
    ];
    let e = env();
    std::thread::scope(|scope| {
        for (name, body, message, line, hint) in cases {
            let e = &e;
            scope.spawn(move || {
                let main = "\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\
                            \\input{sec/part}\n\\end{document}\n";
                let p = e.project(name, &[("main.tex", main), ("sec/part.tex", body)]);
                let r = build(e, &p);
                let d = r
                    .diagnostics
                    .iter()
                    .find(|d| d.message.contains(message))
                    .unwrap_or_else(|| panic!("{name}: {:#?}\n{}", r.diagnostics, r.log));
                // An unclosed environment is only noticed where the outer one ends.
                if line > 0 {
                    assert_eq!(d.line, Some(line), "{name}: {d:?}");
                    assert_eq!(d.file.as_deref(), Some("sec/part.tex"), "{name}: {d:?}");
                }
                assert!(
                    d.hint.as_deref().is_some_and(|h| h.contains(hint)),
                    "{name}: {d:?}"
                );
            });
        }
    });
}

/// TeX follows links whatever `openin_any` says.
#[test]
fn links_leaving_an_untrusted_project_block_compilation() {
    let e = env();
    std::fs::create_dir(e.root.join("outside")).unwrap();
    std::fs::write(
        e.root.join("outside/secret.tex"),
        "\\typeout{LEAKED-SECRET}\n",
    )
    .unwrap();
    let mut cases = vec![
        ("dir", "shared", "outside", "shared/secret"),
        // `via` aliases `.git`, hiding the dot component TeX would refuse.
        ("git", ".git/x", "outside", "via/x/secret"),
    ];
    // File symlinks need privileges on Windows.
    if cfg!(unix) {
        cases.push(("file", "data.tex", "outside/secret.tex", "data"));
    }
    for (name, link, target, input) in cases {
        let main = doc(&format!("\\input{{{input}}}x"));
        let p = e.project(name, &[("main.tex", &main), (".git/HEAD", "ref")]);
        let (from, to) = (Path::new(&p.root).join(link), e.root.join(target));
        if to.is_dir() {
            link_dir(&to, &from);
        } else {
            #[cfg(unix)]
            std::os::unix::fs::symlink(&to, &from).unwrap();
        }
        if name == "git" {
            link_dir(
                &Path::new(&p.root).join(".git"),
                &Path::new(&p.root).join("via"),
            );
        }
        let err = e.core.build_run(&p.id, None).unwrap_err();
        assert_eq!(err.code, Code::NotTrusted, "{name}: {err}");
        assert_eq!(err.detail.unwrap()["links"][0], link);
        assert!(!Path::new(&p.root).join(".litcius/build").exists());
        // Trusted, TeX follows the same link: only the refusal protects.
        if tex(BASE) {
            e.trust(&p.id);
            let r = build(&e, &p);
            assert_success(&r);
            assert!(r.log.contains(&format!("{input}.tex")), "{name}: {}", r.log);
            let events = format!("{:?}", e.events.lock().unwrap());
            assert!(events.contains("LEAKED-SECRET"), "{name}");
        }
    }
    // A link that stays inside is fine.
    if tex(BASE) {
        let main = doc("\\input{alias/part}");
        let p = e.project("inside", &[("main.tex", &main), ("real/part.tex", "ok")]);
        link_dir(
            &Path::new(&p.root).join("real"),
            &Path::new(&p.root).join("alias"),
        );
        assert_success(&build(&e, &p));
    }
}

#[test]
fn build_directories_with_user_files_are_refused() {
    let e = env();
    let main = doc("x");
    let p = e.project(
        "p",
        &[
            ("main.tex", &main),
            ("chapters/one.tex", "a"),
            ("out/notes.log", "n"),
        ],
    );
    for dir in [
        "chapters",
        "out",
        ".litcius/trash",
        ".litcius",
        ".git/x",
        "main.tex",
    ] {
        let mut config = p.config.clone();
        config.build_dir = dir.into();
        let err = e.core.project_set_config(&p.id, config).unwrap_err();
        assert_eq!(err.code, Code::InvalidPath, "{dir}");
    }
    // A hostile project file cannot get around it either.
    std::fs::create_dir_all(Path::new(&p.root).join(".litcius")).unwrap();
    let project_json = Path::new(&p.root).join(".litcius/project.json");
    std::fs::write(project_json, r#"{"buildDir":"out"}"#).unwrap();
    assert_eq!(
        e.core.build_run(&p.id, None).unwrap_err().code,
        Code::InvalidPath
    );
    e.core.build_clean(&p.id).unwrap();
    assert!(Path::new(&p.root).join("out/notes.log").exists());
    let tree = e.call("fsTree", args(&p.id)).unwrap().to_string();
    assert!(
        tree.contains("out/notes.log") && tree.contains("chapters/one.tex"),
        "{tree}"
    );
    assert_eq!(e.core.snapshot_create(&p.id, None).unwrap().file_count, 3);
}

/// A `biber.conf` can rewrite bibliography entries, among other things.
#[test]
fn hostile_biber_conf_is_ignored_when_untrusted() {
    if !tex(&["pdflatex", "latexmk", "biber"]) {
        return;
    }
    let conf = r#"<?xml version="1.0" encoding="UTF-8"?>
<config>
  <sourcemap><maps datatype="bibtex" map_overwrite="1"><map>
    <map_step map_field_set="title" map_field_value="HOSTILECONF"/>
  </map></maps></sourcemap>
</config>
"#;
    let main = "\\documentclass{article}\n\\usepackage[backend=biber]{biblatex}\n\
                \\addbibresource{r.bib}\n\\begin{document}\n\\cite{k}\\printbibliography\n\
                \\end{document}\n";
    let bib = "@article{k,author={A B},title={Honest},journal={J},year={2000}}\n";
    let e = env();
    std::thread::scope(|scope| {
        for latexmk in [true, false] {
            let e = &e;
            scope.spawn(move || {
                let p = e.own(
                    &format!("latexmk-{latexmk}"),
                    &[("main.tex", main), ("r.bib", bib), ("biber.conf", conf)],
                );
                configure(e, &p, |c| c.use_latexmk = latexmk);
                let build_dir = Path::new(&p.root).join(".litcius/build");
                let fresh = || {
                    let _ = std::fs::remove_dir_all(&build_dir);
                    std::fs::create_dir_all(&build_dir).unwrap();
                    std::fs::write(build_dir.join("biber.conf"), conf).unwrap();
                };
                let bbl = || std::fs::read_to_string(build_dir.join("main.bbl")).unwrap();
                fresh();
                assert_success(&build(e, &p));
                assert!(bbl().contains("Honest"), "latexmk={latexmk}");
                assert!(!bbl().contains("HOSTILECONF"), "latexmk={latexmk}: honored");
                // Positive control: biber does read the file when allowed to.
                e.trust(&p.id);
                fresh();
                assert_success(&build(e, &p));
                assert!(
                    bbl().contains("HOSTILECONF"),
                    "latexmk={latexmk}: not read\n{}",
                    bbl()
                );
            });
        }
    });
}

/// A bibliography through Biber, naming `bib`, with `preamble` before it.
fn biblatex(preamble: &str, bib: &str) -> String {
    format!(
        "\\documentclass{{article}}\n\\usepackage[backend=biber]{{biblatex}}\n{preamble}\
         \\addbibresource{{{bib}}}\n\\begin{{document}}\n\\cite{{k}}\\printbibliography\n\
         \\end{{document}}\n"
    )
}

const BIB: &str = "@article{k,author={A B},title={Honest},journal={J},year={2000}}\n";

/// Asserts that the build is refused for Biber and that it never ran.
fn assert_refused_for_biber(e: &Env, p: &ProjectInfo) {
    let refused = e.core.build_run(&p.id, None).unwrap_err();
    assert_eq!(refused.code, Code::NotTrusted, "{refused:?}");
    // Where TeX cannot be confined, that refusal comes first.
    let reason = if cfg!(windows) { "unconfined" } else { "biber" };
    assert_eq!(refused.detail.unwrap()["reason"], reason);
    let build_dir = Path::new(&p.root).join(".litcius/build");
    assert!(!build_dir.join("main.bbl").exists() && !build_dir.join("main.blg").exists());
}

/// Biber evaluates replacement strings of a source map as Perl, and a document
/// can declare one: an untrusted document must never reach Biber.
#[test]
fn a_document_cannot_run_code_through_biber() {
    if !tex(&["pdflatex", "latexmk", "biber"]) {
        return;
    }
    // Newer Biber evaluates the replacement in a Perl `Safe` compartment, which
    // lets arithmetic through and not `open`; older ones run anything. The
    // first step shows that the document's code is evaluated at all.
    let map = "\\DeclareSourcemap{\\maps[datatype=bibtex]{\
               \\map{\\step[fieldsource=title, match=\\regexp{Honest}, \
               replace=\\regexp{Evaluated@{[ 6*7 ]}}]}\
               \\map{\\step[fieldsource=journal, match=\\regexp{J}, \
               replace=\\regexp{@{[ do { open(my $f, q(>), q(biber-ran)); q(Run) } ]}}]}}}\n";
    let main = biblatex(map, "r.bib");
    let e = env();
    // Below the project wherever Biber runs.
    let ran = |p: &ProjectInfo| {
        walk_files(Path::new(&p.root))
            .iter()
            .any(|f| f.file_name().is_some_and(|n| n == "biber-ran"))
    };
    for latexmk in [true, false] {
        let name = format!("latexmk-{latexmk}");
        let p = e.opened(&name, &[("main.tex", &main), ("r.bib", BIB)]);
        configure(&e, &p, |c| c.use_latexmk = latexmk);
        assert_refused_for_biber(&e, &p);
        assert!(!ran(&p), "latexmk={latexmk}: untrusted code ran");
        // Positive control: the code does run when Biber is allowed to.
        e.trust(&p.id);
        assert_success(&build(&e, &p));
        let evaluated = walk_files(Path::new(&p.root)).iter().any(|f| {
            f.extension().is_some_and(|x| x == "bbl")
                && std::fs::read_to_string(f).is_ok_and(|t| t.contains("Evaluated42"))
        });
        assert!(evaluated, "latexmk={latexmk}: the probe no longer works");
    }
}

#[test]
fn biber_runs_only_for_trusted_or_own_projects() {
    if !tex(&["pdflatex", "latexmk", "biber", "bibtex"]) {
        return;
    }
    let e = env();
    // Whatever the data source is: the .bcf is not trusted at all.
    for (n, bib) in ["r.bib", "/etc/hostname", "https://example.invalid/r.bib"]
        .iter()
        .enumerate()
    {
        let p = e.opened(
            &format!("elsewhere-{n}"),
            &[("main.tex", &biblatex("", bib)), ("r.bib", BIB)],
        );
        assert_refused_for_biber(&e, &p);
    }
    // A .bcf written by the document itself does not get Biber started either.
    let forged = "\\documentclass{article}\n\\newwrite\\b\n\\immediate\\openout\\b=\\jobname.bcf\n\
                  \\immediate\\write\\b{<bcf/>}\n\\immediate\\closeout\\b\n\
                  \\begin{document}x\\end{document}\n";
    assert_refused_for_biber(&e, &e.opened("forged", &[("main.tex", forged)]));
    // BibTeX cannot run code, so it needs no trust where TeX is confined.
    let classic = "\\documentclass{article}\n\\begin{document}\\cite{k}\n\
                   \\bibliographystyle{plain}\\bibliography{r}\\end{document}\n";
    let p = e.project("classic", &[("main.tex", classic), ("r.bib", BIB)]);
    assert_success(&build(&e, &p));

    let p = e.own(
        "mine",
        &[("main.tex", &biblatex("", "r.bib")), ("r.bib", BIB)],
    );
    let r = build(&e, &p);
    assert_success(&r);
    no_undefined(&r);
    e.edit(&p.id, "r.bib", &BIB.replace("Honest", "Edited"));
    assert_success(&build(&e, &p));
    std::fs::write(Path::new(&p.root).join("pulled.bib"), "@misc{x}").unwrap();
    let refused = e.core.build_run(&p.id, None).unwrap_err();
    assert_eq!(refused.detail.unwrap()["changed"][0], "pulled.bib");
}

fn walk_files(dir: &Path) -> Vec<std::path::PathBuf> {
    std::fs::read_dir(dir)
        .unwrap()
        .flatten()
        .flat_map(|e| {
            if e.path().is_dir() {
                walk_files(&e.path())
            } else {
                vec![e.path()]
            }
        })
        .collect()
}

#[test]
fn a_file_that_is_away_while_it_is_read_is_built_again() {
    if !tex(BASE) {
        return;
    }
    let mut e = env();
    let part = e.root.join("p/part.tex");
    // As a save that TeX runs into: the file is there again by the time TeX has
    // said that it is not.
    let seen = std::sync::Mutex::new(String::new());
    let options = litcius_core::CoreOptions {
        data_dir: e.root.join("data"),
        os_trash: false,
        ..Default::default()
    };
    e.core = std::sync::Arc::new(litcius_core::Core::new(
        options,
        std::sync::Arc::new(move |event| {
            if let litcius_core::CoreEvent::BuildOutput { chunk, .. } = event {
                let mut seen = seen.lock().unwrap();
                seen.push_str(&chunk);
                if seen.contains("part.tex' not found") && !part.exists() {
                    std::fs::write(&part, "Here again.\n").unwrap();
                }
            }
        }),
    ));
    let p = e.project("p", &[("main.tex", &doc("\\input{part}"))]);
    // latexmk may notice by itself that the file has come.
    configure(&e, &p, |c| c.use_latexmk = false);
    assert_success(&build(&e, &p));
}

#[test]
fn one_build_of_another_document_leaves_the_settings_alone() {
    let e = env();
    let main = doc("main");
    let other = doc("other");
    let p = e.project("p", &[("main.tex", &main), ("other.tex", &other)]);
    let root = std::path::PathBuf::from(&p.root);
    let settings = || std::fs::read(root.join(".litcius/project.json")).ok();
    let before = settings();

    let built = e.core.build_run(&p.id, Some("other.tex")).unwrap();
    assert_eq!(built.status, BuildStatus::Success, "{}", built.log);
    assert_eq!(built.document.as_deref(), Some("other.tex"));
    assert_eq!(settings(), before);
    assert_eq!(
        e.core.build_read_pdf(&p.id).unwrap().document.as_deref(),
        Some("other.tex")
    );
    assert_eq!(
        e.core.layout_map(&p.id).unwrap().reason.as_deref(),
        Some("noBuild")
    );
    assert_eq!(
        e.core.build_run(&p.id, Some("../x.tex")).unwrap_err().code,
        Code::InvalidPath
    );

    assert_eq!(e.core.build_run(&p.id, None).unwrap().document, None);
}
