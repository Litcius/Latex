use std::path::Path;
use std::process::Command;

use litcius_workspace::Workspace;
use serde_json::{json, Value};

fn copy(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy(&entry.path(), &target);
        } else {
            std::fs::copy(entry.path(), target).unwrap();
        }
    }
}

#[test]
fn user_text_survives_gaps_are_reported_and_the_result_compiles() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("ws");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../protocol/fixtures/aerodynamics-synthetic");
    copy(&fixture, &root);
    std::fs::create_dir_all(root.join(".litcius")).unwrap();
    std::fs::write(
        root.join(".litcius/workspace.json"),
        "{\"schemaVersion\":\"1.0\"}",
    )
    .unwrap();
    let workspace = Workspace::open(&root).unwrap();
    let run = |op: &str, args: Value| litcius_si::run(&workspace, op, &args).unwrap();

    let report = run("siGenerate", json!({}));
    assert!(report["gaps"]
        .as_array()
        .unwrap()
        .iter()
        .any(|g| g["missing"] == "equipment" && g["userText"] == false));
    let file = root.join("supplementary/si.tex");
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(!text.contains("Equipment:"));
    // The user writes after one region and edits inside another.
    let text = text
        .replace(
            "% litcius:si end experiment\n",
            "% litcius:si end experiment\nThe balance was calibrated by hand.\n",
        )
        .replace(
            "\\subsection*{Synthetic wind tunnel data}",
            "\\subsection*{My title}",
        );
    std::fs::write(&file, text).unwrap();
    let report = run("siGenerate", json!({}));
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(text.contains("The balance was calibrated by hand."));
    assert!(text.contains("\\subsection*{My title}"));
    assert_eq!(report["sections"][0]["state"], "edited", "{report}");

    let found = Command::new("pdflatex").arg("-version").output();
    if !found.is_ok_and(|o| o.status.success()) {
        assert!(std::env::var("LITCIUS_REQUIRE_TEX").as_deref() != Ok("1"));
        return;
    }
    let out = Command::new("pdflatex")
        .args(["-interaction=nonstopmode", "-halt-on-error"])
        .arg("-output-directory=supplementary")
        .arg("supplementary/si.tex")
        .current_dir(&root)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stdout)
    );
}
