//! What TeX lets a document read with `openin_any=p`, for every way of naming a
//! file outside its folder. An installation that says it refuses such names must
//! then read none of them. One that allows them (TeX Live 2026, and Windows) is
//! not relied on by Litcius, and this only prints what each form does.
mod common;
use common::*;
use std::io::Write as _;
use std::path::Path;
use std::process::Command;

fn say(line: String) {
    // Past the harness, so that CI shows it for a passing test too.
    let _ = writeln!(std::io::stderr(), "confinement: {line}");
}

/// The tool's combined output, with the limits Litcius sets.
fn run(tool: &str, dir: &Path, args: &[&str]) -> (bool, String) {
    let program = litcius_core::toolchain::find(tool).unwrap();
    let out = Command::new(program)
        .args(args)
        .current_dir(dir)
        .env("openin_any", "p")
        .env("openout_any", "p")
        .env("max_print_line", "10000")
        .stdin(std::process::Stdio::null())
        .output()
        .unwrap();
    let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    (out.status.success(), text)
}

/// Absolute and escaping spellings of `target`, a path with forward slashes.
fn forms(target: &str) -> Vec<String> {
    let mut forms = vec![target.to_string(), "../secret.tex".into()];
    if let Some((drive, rest)) = target.split_once(":/") {
        let back = rest.replace('/', "\\");
        forms.extend([
            format!("{}:/{rest}", drive.to_lowercase()),
            format!("{drive}:\\{back}"),
            format!("/{rest}"),
            format!("\\{back}"),
            format!("{drive}:../secret.tex"),
            format!("//localhost/{drive}$/{rest}"),
            format!("\\\\localhost\\{drive}$\\{back}"),
            format!("//?/{drive}:/{rest}"),
            format!("\\\\?\\{drive}:\\{back}"),
            format!("/cygdrive/{}/{rest}", drive.to_lowercase()),
        ]);
    }
    forms
}

#[test]
fn what_tex_reads_and_writes_outside_its_folder() {
    if !tex(&["pdflatex", "latexmk", "kpsewhich"]) {
        return;
    }
    let env = env();
    let dir = env.root.join("project");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(env.root.join("secret.tex"), "TOPSECRET\n").unwrap();
    let target = env.path("secret.tex").replace('\\', "/");
    let forms = forms(&target);

    say(format!(
        "openin_any as kpathsea sees it: {}",
        run("kpsewhich", &dir, &["-var-value=openin_any"]).1.trim()
    ));
    // As `build.rs` asks before it believes the installation.
    let claims = !cfg!(windows)
        && !run("kpsewhich", &dir, &["-safe-in-name=../outside.tex"]).0
        && !run("kpsewhich", &dir, &["-safe-in-name=/outside.tex"]).0;
    say(format!("reads are confined by this installation: {claims}"));
    for form in &forms {
        let input = run("kpsewhich", &dir, &[&format!("-safe-in-name={form}")]).0;
        let output = run("kpsewhich", &dir, &[&format!("-safe-out-name={form}")]).0;
        say(format!(
            "kpsewhich allows {form:?}: read {input}, write {output}"
        ));
    }

    // Proof that a read which is allowed shows up.
    std::fs::write(dir.join("inside.tex"), "CONTROL\n").unwrap();
    let direct = ["-no-shell-escape", "-interaction=nonstopmode", "probe.tex"];
    let through_latexmk = [
        "-norc",
        "-g",
        "-pdf",
        "-interaction=nonstopmode",
        "probe.tex",
    ];
    // Each form in a run of its own: one that ends TeX must not hide the rest.
    for (n, form) in forms.iter().enumerate() {
        let name = form.replace('\\', "\\b ");
        // `\b` is a backslash that TeX does not take for a command
        // (`\csstring` is not in every pdfTeX).
        let source = format!(
            "\\documentclass{{article}}\n\\begin{{document}}\n\
             \\makeatletter\\edef\\b{{\\@backslashchar}}\\makeatother\n\\newread\\r\n\
             \\openin\\r={{inside.tex}} \\read\\r to\\x\\typeout{{FORM control READ \\x}}\\closein\\r\n\
             \\edef\\name{{{name}}}\n\
             \\openin\\r={{\\name}} \\ifeof\\r\\typeout{{FORM {n} openin blocked}}\
             \\else\\read\\r to\\x\\typeout{{FORM {n} openin READ \\x}}\\fi\\closein\\r\n\
             \\typeout{{FORM {n} size [\\pdffilesize{{\\name}}]}}\nx\n\\end{{document}}\n"
        );
        std::fs::write(dir.join("probe.tex"), source).unwrap();
        for (tool, args) in [("pdflatex", &direct[..]), ("latexmk", &through_latexmk[..])] {
            let _ = std::fs::remove_file(dir.join("probe.log"));
            let (ran, output) = run(tool, &dir, args);
            // The console has what a log cut short by a crash has lost.
            let log = std::fs::read_to_string(dir.join("probe.log")).unwrap_or_default();
            let text = format!("{log}\n{output}");
            let lines: Vec<&str> = log
                .lines()
                .filter(|l| l.starts_with("FORM ") || l.contains("Not reading"))
                .collect();
            for line in &lines {
                say(format!("{tool}: {line}"));
            }
            let finished = lines.iter().any(|l| l.contains(&format!("FORM {n} size")));
            if !finished {
                let tail: Vec<&str> = output.lines().rev().take(8).collect();
                say(format!(
                    "{tool}: form {n} {form:?} ended the run (success {ran}): {tail:?}"
                ));
            }
            assert!(text.contains("FORM control READ CONTROL"), "{text}");
            if claims {
                assert!(
                    lines.contains(&format!("FORM {n} openin blocked").as_str()),
                    "{text}"
                );
                assert!(!text.contains("READ TOPSECRET"), "{text}");
                assert!(!text.contains("size [1"), "{text}");
            }
        }
    }

    // Writing, one absolute name in a run of its own, as a refusal is fatal.
    let written = env.root.join("written.tex");
    let source = format!(
        "\\documentclass{{article}}\n\\begin{{document}}\n\\newwrite\\w\n\
         \\immediate\\openout\\w={{{}}}\n\\immediate\\write\\w{{x}}\nx\n\\end{{document}}\n",
        env.path("written.tex").replace('\\', "/")
    );
    std::fs::write(dir.join("out.tex"), source).unwrap();
    run(
        "pdflatex",
        &dir,
        &["-no-shell-escape", "-interaction=nonstopmode", "out.tex"],
    );
    say(format!(
        "absolute \\openout wrote outside: {}",
        written.exists()
    ));
    if !cfg!(windows) {
        assert!(!written.exists());
    }
}
