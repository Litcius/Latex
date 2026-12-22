//! The MiKTeX trust rule, against a stand-in installation. A test binary of its
//! own, because it puts the stand-in on `PATH`.
mod common;
use common::*;
use litcius_core::{Code, CoreError};
use serde_json::{json, Value};
use std::path::Path;

/// On Unix the tools "compile" by writing nothing; on Windows they only need to
/// be found, as the rule applies before anything runs.
fn fake_miktex(dir: &Path) {
    std::fs::create_dir_all(dir).unwrap();
    for tool in ["pdflatex", "lualatex", "latexmk"] {
        if cfg!(windows) {
            std::fs::write(dir.join(format!("{tool}.exe")), "").unwrap();
            continue;
        }
        let path = dir.join(tool);
        std::fs::write(&path, "#!/bin/sh\necho \"$@\"\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }
}

fn refused_for_miktex(result: &Result<Value, CoreError>) -> bool {
    result.as_ref().is_err_and(|e| {
        e.code == Code::NotTrusted && e.detail.as_ref().is_some_and(|d| d["reason"] == "miktex")
    })
}

#[test]
fn miktex_compiles_only_trusted_or_locally_created_projects() {
    let env = env();
    let bin = env.root.join("MiKTeX/miktex/bin/x64");
    fake_miktex(&bin);
    // The only test in this binary, so nothing else reads the variable now.
    std::env::set_var("PATH", &bin);

    let build = |id: &str| env.call("buildRun", args(id));
    let alone = |id: &str| {
        env.call(
            "buildStandalone",
            json!({ "projectId": id, "source": "\\documentclass{article}", "name": "f" }),
        )
    };

    // Opened from disk.
    let opened = env.opened("opened", &[("main.tex", "\\documentclass{article}")]);
    assert!(refused_for_miktex(&build(&opened.id)));
    assert!(refused_for_miktex(&alone(&opened.id)));
    env.trust(&opened.id);
    assert!(!refused_for_miktex(&build(&opened.id)));
    assert!(!refused_for_miktex(&alone(&opened.id)));

    // Created here: compiles untrusted, and gains nothing else.
    let parent = env.root.to_string_lossy().into_owned();
    let made = env.core.project_create(&parent, "made", "blank").unwrap();
    assert!(!made.trusted);
    assert!(!refused_for_miktex(&build(&made.id)));
    assert!(!refused_for_miktex(&alone(&made.id)));
    let original = std::fs::read(env.root.join("made/main.tex")).unwrap();
    std::fs::write(
        env.root.join("made/main.tex"),
        "% !TEX program = lualatex\n\\documentclass{article}",
    )
    .unwrap();
    assert_eq!(build(&made.id).unwrap_err().code, Code::NotTrusted);
    std::fs::write(env.root.join("made/main.tex"), original).unwrap();

    // The exemption lasts only while everything in it was written here. A
    // build that is let through fails in the stand-in, not with a refusal.
    let refused_for = |result: &Result<Value, CoreError>, file: &str| {
        refused_for_miktex(result)
            && result.as_ref().unwrap_err().detail.as_ref().unwrap()["changed"]
                .to_string()
                .contains(file)
    };
    let main = env.root.join("made/main.tex");
    let edited = "\\documentclass{article}% edited here";
    env.edit(&made.id, "main.tex", edited);
    env.call(
        "fsWriteText",
        json!({ "projectId": made.id, "path": "part.tex", "text": "new", "baseRev": null }),
    )
    .unwrap();
    std::fs::write(env.root.join("made/figure.png"), b"\x89PNG\r\n\x1a\n...").unwrap();
    std::fs::write(env.root.join("made/.gitignore"), "*.aux\n").unwrap();
    assert!(!refused_for_miktex(&build(&made.id)));

    // A file copied in, one under .litcius, and one imported through the app.
    for foreign in ["copied.tex", ".litcius/pulled.tex"] {
        let path = env.root.join("made").join(foreign);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "from elsewhere").unwrap();
        assert!(refused_for(&build(&made.id), foreign), "{foreign}");
        assert!(refused_for(&alone(&made.id), foreign), "{foreign}");
        std::fs::remove_file(path).unwrap();
    }
    env.call(
        "fsWriteBinary",
        json!({ "projectId": made.id, "path": "data.tex", "base64": "aGk=", "overwrite": false }),
    )
    .unwrap();
    assert!(refused_for(&build(&made.id), "data.tex"));
    env.call(
        "fsDelete",
        json!({ "projectId": made.id, "path": "data.tex" }),
    )
    .unwrap();
    assert!(!refused_for_miktex(&build(&made.id)));

    // Changed by a sync or another program: saving on top does not adopt it.
    std::fs::write(&main, "\\documentclass{article}% theirs").unwrap();
    assert!(refused_for(&build(&made.id), "main.tex"));
    env.edit(
        &made.id,
        "main.tex",
        "\\documentclass{article}% theirs and mine",
    );
    assert!(refused_for(&build(&made.id), "main.tex"));
    env.trust(&made.id);
    assert!(!refused_for_miktex(&build(&made.id)));
    env.core.project_set_trust(&made.id, false).unwrap();

    // An imported archive is not "created here", even at a reused path.
    let dest = env.path("made.zip");
    env.call(
        "projectExportZip",
        json!({ "projectId": made.id, "dest": dest }),
    )
    .unwrap();
    env.call("projectClose", args(&made.id)).unwrap();
    std::fs::remove_dir_all(env.root.join("made")).unwrap();
    let imported = env.core.project_import_zip(&dest, &parent, "made").unwrap();
    assert!(refused_for_miktex(&build(&imported.id)));
}
