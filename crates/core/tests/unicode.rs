//! Folder and file names with spaces and Hangul, which TeX, latexmk, biber and
//! SyncTeX all have to survive, and the standalone compilation.
mod common;
use base64::Engine as _;
use common::*;
use litcius_core::{BuildStatus, Code, Core, CoreOptions};
use serde_json::json;
use std::sync::Arc;

const PROJECT: &str = "내 문서 폴더/졸업 논문";

fn files() -> [(&'static str, &'static str); 3] {
    [
        (
            "main.tex",
            "\\documentclass{article}\n\\begin{document}\n\\input{chapters/서론}\n\
             \\cite{key}\n\\bibliographystyle{plain}\n\\bibliography{refs}\n\\end{document}\n",
        ),
        ("chapters/서론.tex", "First line.\nSecond line.\n"),
        (
            "refs.bib",
            "@book{key, title={T}, author={A}, publisher={P}, year={2000}}\n",
        ),
    ]
}

/// The application data folder, and so the home folder, can be Korean too.
fn korean_home() -> Env {
    let mut env = env();
    let options = CoreOptions {
        data_dir: env.root.join("사용자 홍길동/데이터"),
        os_trash: false,
        ..Default::default()
    };
    env.core = Arc::new(Core::new(options, Arc::new(|_| {})));
    env
}

/// The file names in the kept SyncTeX data, as bytes, for a failure.
fn synctex_inputs(folder: &std::path::Path) -> String {
    use std::io::Read as _;
    let mut out = String::new();
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            out += &synctex_inputs(&path);
        } else if path.file_name().is_some_and(|n| n == "last.synctex.gz") {
            let mut plain = Vec::new();
            let file = std::fs::File::open(&path).unwrap();
            let _ = flate2::read::GzDecoder::new(file).read_to_end(&mut plain);
            for line in plain.split(|&b| b == b'\n') {
                if line.starts_with(b"Input:") && !line.ends_with(b".sty") {
                    out += &format!("{}\n", line.escape_ascii());
                }
            }
        }
    }
    out
}

#[test]
fn a_project_with_hangul_and_spaces_compiles_and_syncs_positions() {
    if !tex(&["pdflatex", "latexmk", "bibtex"]) {
        return;
    }
    let env = korean_home();
    let p = env.project(PROJECT, &files());
    let result = env.core.build_run(&p.id, None).unwrap();
    assert_eq!(result.status, BuildStatus::Success, "{}", result.log);

    let forward = env
        .call(
            "synctexForward",
            json!({ "projectId": p.id, "path": "chapters/서론.tex", "line": 1 }),
        )
        .unwrap();
    let rect = &forward[0];
    assert!(rect.is_object(), "{forward}\n{}", synctex_inputs(&env.root));
    let inverse = env
        .call(
            "synctexInverse",
            json!({ "projectId": p.id, "page": rect["page"],
                "x": rect["x"].as_f64().unwrap() + 2.0,
                "y": rect["y"].as_f64().unwrap() + 2.0 }),
        )
        .unwrap();
    assert_eq!(inverse["path"], "chapters/서론.tex", "{inverse}");

    // An error in the Korean file is reported against it.
    env.edit(&p.id, "chapters/서론.tex", "Fine.\n\\nosuchcommand\n");
    let result = env.core.build_run(&p.id, None).unwrap();
    assert_eq!(result.status, BuildStatus::Failed);
    assert!(
        result
            .diagnostics
            .iter()
            .any(|d| d.file.as_deref() == Some("chapters/서론.tex") && d.line == Some(2)),
        "{:#?}\n{}",
        result.diagnostics,
        result.log
    );
}

/// The pass loop without latexmk, which is what Windows uses for such names.
#[test]
fn a_project_with_hangul_compiles_without_latexmk() {
    if !tex(&["pdflatex", "bibtex"]) {
        return;
    }
    let env = korean_home();
    let p = env.project(PROJECT, &files());
    let mut config = p.config.clone();
    config.root_document = Some("main.tex".into());
    config.use_latexmk = false;
    env.core.project_set_config(&p.id, config).unwrap();
    let result = env.core.build_run(&p.id, None).unwrap();
    assert_eq!(result.status, BuildStatus::Success, "{}", result.log);
    assert!(
        !result.log.contains("undefined citations"),
        "{}",
        result.log
    );
}

#[test]
fn hangul_names_work_for_files_search_and_archives() {
    let env = korean_home();
    let p = env.project(PROJECT, &files());
    let id = &p.id;
    env.call(
        "fsRename",
        json!({ "projectId": id, "from": "refs.bib", "to": "참고 문헌.bib" }),
    )
    .unwrap();
    let found = env
        .call(
            "searchProject",
            json!({ "projectId": id, "query": "Second",
                "regex": false, "caseSensitive": true, "wholeWord": false }),
        )
        .unwrap();
    assert!(found.to_string().contains("chapters/서론.tex"), "{found}");
    let dest = env.path("보관 파일.zip");
    env.call("projectExportZip", json!({ "projectId": id, "dest": dest }))
        .unwrap();
    let copy = env
        .call(
            "projectImportZip",
            json!({ "zipPath": dest, "parent": env.path("내 문서 폴더"), "name": "복사본 하나" }),
        )
        .unwrap();
    let text = env
        .call(
            "fsReadText",
            json!({ "projectId": copy["id"], "path": "chapters/서론.tex" }),
        )
        .unwrap();
    assert!(text["text"].as_str().unwrap().starts_with("First"));
}

#[test]
fn a_standalone_document_compiles_alone_and_cannot_read_outside() {
    if !tex(&["pdflatex", "latexmk"]) {
        return;
    }
    let env = korean_home();
    // Where TeX cannot confine reads, a folder from elsewhere does not compile
    // at all; one started in Litcius does.
    let p = env.opened(PROJECT, &files());
    let mine = env.project("mine", &[("main.tex", "x")]);
    let call = |id: &str, source: String| {
        env.call(
            "buildStandalone",
            json!({ "projectId": id, "source": source, "name": "그림 1" }),
        )
    };
    let alone = |source: String| call(&p.id, source);
    let doc = |body: &str| {
        format!("\\documentclass{{article}}\n\\begin{{document}}\n{body}\n\\end{{document}}\n")
    };
    let own = if cfg!(windows) { &mine.id } else { &p.id };
    let made = call(own, doc("A plot.")).unwrap();
    let pdf = base64::engine::general_purpose::STANDARD
        .decode(made["base64"].as_str().unwrap())
        .unwrap();
    assert!(pdf.starts_with(b"%PDF"));
    assert!(made["log"].as_str().unwrap().contains("figure.tex"));

    std::fs::write(env.root.join("secret.tex"), "SECRET").unwrap();
    let secret = env.path("secret.tex").replace('\\', "/");
    for source in [
        doc(&format!("\\input{{{secret}}}")),
        doc("\\input{main}"),
        doc("\\immediate\\write18{echo x}\\nosuch"),
    ] {
        let error = alone(source).unwrap_err();
        let expected = if cfg!(windows) {
            Code::NotTrusted
        } else {
            Code::InvalidInput
        };
        assert_eq!(error.code, expected, "{error:?}");
        assert!(!format!("{error:?}").contains("SECRET "), "{error:?}");
    }
    // Nothing is left behind, in the project or in the data folder.
    let left = std::fs::read_dir(env.root.join("사용자 홍길동/데이터/standalone")).unwrap();
    assert_eq!(left.count(), 0);
    assert!(!env.root.join(PROJECT).join("figure.tex").exists());
}
