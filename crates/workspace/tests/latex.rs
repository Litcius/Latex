//! The generated macro files compile with plain LaTeX.
mod common;
use common::*;
use litcius_workspace::*;
use std::io::Write;
use std::path::Path;
use std::process::Command;

/// Skips TeX tests visibly, or fails them when LITCIUS_REQUIRE_TEX=1.
fn tex(tool: &str) -> bool {
    let found = Command::new(tool)
        .arg("--version")
        .output()
        .is_ok_and(|o| o.status.success());
    if !found {
        assert!(
            std::env::var("LITCIUS_REQUIRE_TEX").as_deref() != Ok("1"),
            "LITCIUS_REQUIRE_TEX=1 but missing {tool}"
        );
        let _ = writeln!(std::io::stderr(), "SKIPPED TeX test: missing {tool}");
    }
    found
}

fn compile(tool: &str, root: &Path, file: &str) -> (bool, String) {
    let out = Command::new(tool)
        .args([
            "-interaction=nonstopmode",
            "-halt-on-error",
            "-no-shell-escape",
        ])
        .arg(file)
        .env("openin_any", "p")
        .env("openout_any", "p")
        .current_dir(root)
        .output()
        .unwrap();
    (
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).into_owned(),
    )
}

#[test]
fn the_example_manuscript_compiles() {
    for tool in ["pdflatex", "xelatex", "lualatex"] {
        if tex(tool) {
            let tmp = example();
            let (ok, log) = compile(tool, tmp.path(), "manuscript/main.tex");
            assert!(ok, "{tool}: {log}");
        }
    }
}

#[test]
fn awkward_values_units_and_reinput_compile() {
    if !tex("pdflatex") {
        return;
    }
    let mut values = vec![
        NumericValue::new("Negative", "-0.50"),
        NumericValue::new("Tiny", "-1.6e-19"),
        NumericValue::new("Avogadro", "6.022E+23"),
    ];
    for (i, unit) in [
        "m s^-2",
        "kg^{-1}",
        "%",
        "a_b & c # d $ ~ \\input{x}",
        "{ } ^ ^{2 \\fi",
        "µm ° Ω · × ± − ² ³",
        "<|>\"--",
        "\\",
    ]
    .iter()
    .enumerate()
    {
        let mut v = NumericValue::new(&format!("U{}", "x".repeat(i + 1)), "1");
        v.unit = Some(unit.to_string());
        values.push(v);
    }
    let set = ValueSet::new(values);
    let mut body = String::new();
    for name in set.macro_names() {
        body.push_str(&format!("\\{name}{{}} $\\{name}$\\par\n"));
    }
    // Math mode is only meant for numbers.
    let body: String = body
        .lines()
        .map(|l| match l.split_once("Unit{} $") {
            Some((text, _)) => format!("{text}Unit{{}}\\par\n"),
            None => format!("{l}\n"),
        })
        .collect();
    let tmp = tempfile::tempdir().unwrap();
    put(tmp.path(), "v.tex", &set.to_latex("v.tex").unwrap());
    let document = |preamble: &str| {
        format!(
            "\\documentclass{{article}}\n{preamble}\\begin{{document}}\n\
             \\input{{v.tex}}\n{body}\\end{{document}}\n"
        )
    };
    put(
        tmp.path(),
        "main.tex",
        &document("\\input{v.tex}\n\\input{v.tex}\n"),
    );
    for tool in ["pdflatex", "xelatex", "lualatex"] {
        if tex(tool) {
            let (ok, log) = compile(tool, tmp.path(), "main.tex");
            assert!(ok, "{tool}: {log}");
        }
    }

    // A name already in use is an error, not a silent redefinition.
    put(
        tmp.path(),
        "main.tex",
        &document("\\newcommand{\\Negative}{}\n"),
    );
    let (ok, log) = compile("pdflatex", tmp.path(), "main.tex");
    assert!(!ok && log.contains("already defined"), "{log}");
}
