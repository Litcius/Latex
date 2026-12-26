//! Previews of TikZ, pgfplots and chemfig snippets against real TeX.
mod common;
use common::*;
use serde_json::{json, Value};

const DOCUMENT: &str = r"\documentclass{article}
\usepackage{pgfplots,chemfig}
\pgfplotsset{compat=1.16}
\input{macros}
\begin{document}
Body text that the preview never reads.
\end{document}
";

const CHART: &str = r"\begin{tikzpicture}\begin{axis}[ybar, ymin=0, ymax=100]
\addplot table {data.dat};
\end{axis}\end{tikzpicture}";

fn render(env: &Env, id: &str, snippet: &str) -> Result<Value, litcius_core::CoreError> {
    env.call(
        "renderSnippet",
        json!({ "projectId": id, "snippet": snippet, "document": null, "slot": "1" }),
    )
}

/// Some installations have chemfig without the `simplekv` it reads.
fn chemfig_loads() -> bool {
    let found = ["pgfplots.sty", "chemfig.sty", "simplekv.tex"]
        .iter()
        .all(|file| {
            std::process::Command::new("kpsewhich")
                .arg(file)
                .output()
                .is_ok_and(|out| out.status.success())
        });
    if !found {
        use std::io::Write as _;
        let _ = writeln!(std::io::stderr(), "SKIPPED TeX test: pgfplots or chemfig");
    }
    found
}

fn pdf(reply: Result<Value, litcius_core::CoreError>) -> String {
    let reply = reply.unwrap();
    reply["rev"].as_str().unwrap().to_string()
}

#[test]
fn snippets_are_set_after_the_preamble_and_kept_outside_the_project() {
    if !tex(&["pdflatex", "kpsewhich"]) || !chemfig_loads() {
        return;
    }
    let env = env();
    let project = env.project(
        "p",
        &[
            ("main.tex", DOCUMENT),
            (
                "macros.tex",
                "\\newcommand{\\mol}{\\chemfig{CH_3-C(=[2]O)-OH}}\n",
            ),
            ("data.dat", "1 45\n2 62\n3 78\n"),
        ],
    );
    env.trust_on_windows(&project.id);
    let id = &project.id;
    let files = || {
        litcius_core::fsops::walk(&env.root.join("p"), None)
            .into_iter()
            .map(|(_, rel)| rel)
            .collect::<Vec<_>>()
    };
    let before = files();

    let chart = pdf(render(&env, id, CHART));
    let molecules = pdf(render(&env, id, r"\chemfig{*6(=-=-=-)} \qquad \mol"));
    let diagram = pdf(render(
        &env,
        id,
        r"\begin{tikzpicture}\draw (0,0) -- (1,1);\end{tikzpicture}",
    ));
    assert!(chart != molecules && molecules != diagram);
    // a data file the picture reads is part of what was rendered
    env.edit(id, "data.dat", "1 45\n2 62\n3 92\n");
    assert_ne!(pdf(render(&env, id, CHART)), chart);
    // no file of the user's was made or changed, and the work folder is gone
    assert_eq!(files(), before);
    assert!(!env.root.join("p/.litcius/build").exists());
    assert!(!env.root.join("p/.litcius/preview").exists());

    // shell escape stays off, in a trusted project too
    env.trust(id);
    let marker = env.root.join("escaped");
    let escape = format!(
        r"\immediate\write18{{echo x > '{}'}}a",
        marker.to_string_lossy().replace('\\', "/")
    );
    render(&env, id, &escape).unwrap();
    assert!(!marker.exists());

    let error = render(&env, id, r"\undefinedpicture").unwrap_err();
    assert!(
        error.message.contains("Undefined control sequence"),
        "{error:?}"
    );
    assert_eq!(error.detail.unwrap()["reason"], "tex");
    assert_eq!(files(), before);
}

#[test]
fn paths_in_korean_with_spaces_work_and_a_leftover_folder_is_cleared() {
    if !tex(&["pdflatex", "kpsewhich"]) {
        return;
    }
    let mut env = env();
    env.core = std::sync::Arc::new(litcius_core::Core::new(
        litcius_core::CoreOptions {
            data_dir: env.root.join("홍 길동/앱 데이터"),
            os_trash: false,
            ..Default::default()
        },
        std::sync::Arc::new(|_| {}),
    ));
    let project = env.project(
        "내 문서/졸업 논문",
        &[(
            "main.tex",
            "\\documentclass{article}\\begin{document}x\\end{document}\n",
        )],
    );
    env.trust_on_windows(&project.id);
    let folder = env.root.join("내 문서/졸업 논문/.litcius/preview");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("litcius-preview-snippet.tex"), "\\stale").unwrap();
    pdf(render(&env, &project.id, "\\fbox{a}"));
    assert!(!folder.exists());
}

#[test]
fn an_untrusted_project_from_elsewhere_follows_the_build_rules() {
    if !tex(&["pdflatex", "kpsewhich"]) {
        return;
    }
    let env = env();
    let project = env.opened(
        "p",
        &[(
            "main.tex",
            "\\documentclass{article}\\begin{document}x\\end{document}\n",
        )],
    );
    let build = env.call("buildRun", args(&project.id));
    let preview = render(&env, &project.id, "x");
    // refused together, or both allowed: whatever this TeX installation can confine
    assert_eq!(build.is_ok(), preview.is_ok(), "{build:?} {preview:?}");
}
