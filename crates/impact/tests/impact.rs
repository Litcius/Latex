//! Claims and impact reports against the synthetic aerodynamics workspace.

use std::path::Path;
use std::process::Command;

use litcius_impact::run;
use litcius_workspace::{self as ws, Workspace};
use serde_json::{json, Value};

const CLAIM: &str = "The lift curve slope was \\LiftCurveSlope{} \\LiftCurveSlopeUnit{}";

fn copy(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        match entry.file_type().unwrap().is_dir() {
            true => copy(&entry.path(), &target),
            false => drop(std::fs::copy(entry.path(), target).unwrap()),
        }
    }
}

fn example() -> (tempfile::TempDir, Workspace) {
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../protocol/fixtures/aerodynamics-synthetic");
    let tmp = tempfile::tempdir().unwrap();
    copy(&fixture, tmp.path());
    let ws = Workspace::open(tmp.path()).unwrap();
    (tmp, ws)
}

fn read(ws: &Workspace, path: &str) -> String {
    std::fs::read_to_string(ws.root().join(path)).unwrap()
}

fn write(ws: &Workspace, path: &str, text: &str) {
    std::fs::write(ws.root().join(path), text).unwrap();
}

/// Applies the edits of a result to the files, as an editor would.
fn apply(ws: &Workspace, result: &Value) {
    let mut edits = result["edits"].as_array().unwrap().clone();
    edits.sort_by_key(|e| std::cmp::Reverse(e["from"].as_u64()));
    for edit in edits {
        let path = edit["path"].as_str().unwrap();
        let mut units: Vec<u16> = read(ws, path).encode_utf16().collect();
        let range = edit["from"].as_u64().unwrap() as usize..edit["to"].as_u64().unwrap() as usize;
        units.splice(range, edit["text"].as_str().unwrap().encode_utf16());
        write(ws, path, &String::from_utf16(&units).unwrap());
    }
}

fn selection(ws: &Workspace, path: &str, text: &str) -> (usize, usize) {
    let all = read(ws, path);
    let at = all.find(text).unwrap();
    let from = all[..at].encode_utf16().count();
    (from, from + text.encode_utf16().count())
}

fn claim(ws: &Workspace, text: &str, evidence: Value) -> String {
    let (from, to) = selection(ws, "manuscript/main.tex", text);
    let made = run(
        ws,
        "claimCreate",
        &json!({ "path": "manuscript/main.tex", "from": from, "to": to, "evidence": evidence }),
    )
    .unwrap();
    apply(ws, &made);
    made["claimId"].as_str().unwrap().into()
}

fn state_of(ws: &Workspace, id: &str) -> Value {
    let all = run(ws, "claims", &json!({})).unwrap();
    let found = all["claims"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["claimId"] == id);
    found.unwrap_or_else(|| panic!("{all}")).clone()
}

fn review(ws: &Workspace, id: &str) -> ws::Result<Value> {
    let hash = state_of(ws, id)["stateHash"].clone();
    run(
        ws,
        "claimReview",
        &json!({ "claimId": id, "stateHash": hash }),
    )
}

/// Publishes a new value set with one number changed, and its macro file.
fn publish(ws: &Workspace, name: &str, value: &str) {
    let catalog = ws.load().unwrap();
    let manifest = |id: &str| catalog.artifacts[id].value.clone();
    let mut set: Value =
        serde_json::from_str(&read(ws, "results/values/aerodynamics.values.json")).unwrap();
    for v in set["values"].as_array_mut().unwrap() {
        if v["name"] == name {
            v["value"] = value.into();
        }
    }
    let set = <ws::ValueSet as ws::Document>::from_json(set.to_string().as_bytes()).unwrap();
    let mut publication = ws
        .begin(vec![
            manifest("aerodynamics-values"),
            manifest("aerodynamics-macros"),
        ])
        .unwrap();
    publication.allow_overwrite();
    publication
        .stage("aerodynamics-values", &ws::Document::to_json(&set).unwrap())
        .unwrap();
    publication
        .stage(
            "aerodynamics-macros",
            set.to_latex("results/values/aerodynamics.tex")
                .unwrap()
                .as_bytes(),
        )
        .unwrap();
    publication.commit().unwrap();
}

fn pdf_text(ws: &Workspace) -> Option<String> {
    let compiled = Command::new("pdflatex")
        .args(["-interaction=nonstopmode", "-halt-on-error"])
        .arg("manuscript/main.tex")
        .current_dir(ws.root())
        .output();
    let Ok(compiled) = compiled else {
        assert!(std::env::var("LITCIUS_REQUIRE_TEX").as_deref() != Ok("1"));
        return None;
    };
    let log = String::from_utf8_lossy(&compiled.stdout);
    assert!(compiled.status.success(), "{log}");
    let text = Command::new("pdftotext")
        .args(["main.pdf", "-"])
        .current_dir(ws.root())
        .output()
        .ok()?;
    Some(String::from_utf8_lossy(&text.stdout).into())
}

fn slope() -> Value {
    json!([{ "artifactId": "aerodynamics-values", "valueName": "LiftCurveSlope" }])
}

#[test]
fn markers_change_nothing_and_follow_the_text() {
    let (_tmp, ws) = example();
    let original = read(&ws, "manuscript/main.tex");
    let before = pdf_text(&ws);
    let id = claim(&ws, CLAIM, slope());
    let marked = read(&ws, "manuscript/main.tex");
    assert!(marked.contains(&format!("%litcius:begin:{id}")), "{marked}");
    assert_eq!(pdf_text(&ws), before);

    let found = state_of(&ws, &id);
    assert_eq!(found["state"], "unchanged", "{found}");
    assert_eq!(found["anchor"]["status"], "resolved");
    assert_eq!(found["anchor"]["section"], "Synthetic lift curve");

    // The marked block is moved to another file that the manuscript inputs.
    let begin = marked.find("%litcius:begin:").unwrap();
    let end_marker = format!("%litcius:end:{id}\n");
    let end = marked.find(&end_marker).unwrap() + end_marker.len();
    let block = &marked[begin..end];
    write(&ws, "manuscript/results.tex", block);
    let moved = marked.replace(block, "\\input{manuscript/results}\n");
    write(&ws, "manuscript/main.tex", &moved);
    let found = state_of(&ws, &id);
    assert_eq!(found["state"], "unchanged", "{found}");
    assert_eq!(found["anchor"]["path"], "manuscript/results.tex");
    assert_eq!(found["anchor"]["section"], "Synthetic lift curve");

    // Copying the block makes the link ambiguous; it is not guessed.
    write(&ws, "manuscript/copy.tex", block);
    let found = state_of(&ws, &id);
    assert_eq!(found["anchor"]["reason"], "duplicated", "{found}");
    assert_eq!(found["state"], "reviewRequired");
    assert!(review(&ws, &id).is_err());
    std::fs::remove_file(ws.root().join("manuscript/copy.tex")).unwrap();

    // Markers deleted: the text is offered as a candidate, then reanchored.
    std::fs::remove_file(ws.root().join("manuscript/results.tex")).unwrap();
    write(&ws, "manuscript/main.tex", &original);
    let found = state_of(&ws, &id);
    assert_eq!(found["anchor"]["reason"], "missing", "{found}");
    assert_eq!(
        found["anchor"]["candidates"][0]["file"],
        "manuscript/main.tex"
    );
    let (from, to) = selection(&ws, "manuscript/main.tex", CLAIM);
    let again = run(
        &ws,
        "claimReanchor",
        &json!({ "claimId": id, "path": "manuscript/main.tex", "from": from, "to": to }),
    )
    .unwrap();
    apply(&ws, &again);
    assert_eq!(state_of(&ws, &id)["state"], "unchanged");

    // Removing the claim restores the text exactly.
    let removed = run(&ws, "claimRemove", &json!({ "claimId": id })).unwrap();
    apply(&ws, &removed);
    assert_eq!(read(&ws, "manuscript/main.tex"), original);
}

#[test]
fn a_claim_inside_a_line() {
    let (_tmp, ws) = example();
    let original = read(&ws, "manuscript/main.tex");
    let before = pdf_text(&ws);
    for text in [
        "and \\ExperimentalSampleCount{} samples.",
        "intercept \\LiftIntercept,",
    ] {
        let id = claim(&ws, text, slope());
        assert_eq!(
            pdf_text(&ws),
            before,
            "{}",
            read(&ws, "manuscript/main.tex")
        );
        assert_eq!(state_of(&ws, &id)["anchor"]["quote"], text);
        let removed = run(&ws, "claimRemove", &json!({ "claimId": id })).unwrap();
        apply(&ws, &removed);
        assert_eq!(read(&ws, "manuscript/main.tex"), original);
    }
}

#[test]
fn a_figure_block_can_be_moved_and_resized() {
    let (_tmp, ws) = example();
    let block = "\\begin{figure}[t]\n  \\centering\n  \\includegraphics{results/figures/lift_curve.pdf}\n\\end{figure}";
    let text = read(&ws, "manuscript/main.tex")
        .replace("\\includegraphics{results/figures/lift_curve.pdf}", block);
    write(&ws, "manuscript/main.tex", &text);
    let id = claim(&ws, block, json!([{ "artifactId": "lift-curve-figure" }]));
    review(&ws, &id).unwrap();
    let marked = read(&ws, "manuscript/main.tex");
    let from = marked.find("\\begin{figure}").unwrap();
    let to = marked.find("\\end{figure}\n").unwrap() + "\\end{figure}\n".len();
    let float = marked[from..to].to_string();
    assert!(
        float.contains("%litcius:begin:") && float.contains("%litcius:end:"),
        "{marked}"
    );

    // What a layout editor does: move the environment and change its size.
    let resized = float.replace("[t]", "[htbp]").replace(
        "\\includegraphics{",
        "\\includegraphics[width=0.5\\linewidth]{",
    );
    let mut moved = marked.replace(&float, "");
    moved = moved.replace("\\end{document}", &format!("{resized}\\end{{document}}"));
    write(&ws, "manuscript/main.tex", &moved);
    let found = state_of(&ws, &id);
    assert_eq!(found["state"], "reviewed", "{found}");
    assert!(pdf_text(&ws).is_none_or(|t| !t.contains("litcius")));
}

#[test]
fn selections_that_would_change_the_document_are_refused() {
    let (_tmp, ws) = example();
    for text in ["ift curve", "SYNTHETIC example", "documentclass{article}"] {
        let (from, to) = selection(&ws, "manuscript/main.tex", text);
        let refused = run(
            &ws,
            "claimCreate",
            &json!({ "path": "manuscript/main.tex", "from": from, "to": to, "evidence": slope() }),
        );
        assert!(refused.is_err(), "{text}");
    }
    let unknown = json!([{ "artifactId": "aerodynamics-values", "valueName": "Nothing" }]);
    let (from, to) = selection(&ws, "manuscript/main.tex", CLAIM);
    let args =
        json!({ "path": "manuscript/main.tex", "from": from, "to": to, "evidence": unknown });
    assert_eq!(
        run(&ws, "claimCreate", &args).unwrap_err().code,
        ws::Code::NotFound
    );
    assert!(ws.claims().unwrap().0.is_empty());
}

#[test]
fn review_states_and_impact() {
    let (_tmp, ws) = example();
    let slope_claim = claim(&ws, CLAIM, slope());
    let figure = claim(
        &ws,
        "\\includegraphics{results/figures/lift_curve.pdf}",
        json!([{ "artifactId": "lift-curve-figure" }]),
    );
    let reviewed = review(&ws, &slope_claim).unwrap();
    assert_eq!(reviewed["state"], "reviewed", "{reviewed}");
    let manuscript = read(&ws, "manuscript/main.tex");

    // Another value changed: this claim's number did not.
    publish(&ws, "LiftIntercept", "0.2500");
    assert_eq!(state_of(&ws, &slope_claim)["state"], "automaticallyUpdated");

    let stale_hash = state_of(&ws, &slope_claim)["stateHash"].clone();
    publish(&ws, "LiftCurveSlope", "0.1100");
    let found = state_of(&ws, &slope_claim);
    assert_eq!(found["state"], "reviewRequired", "{found}");
    assert_eq!(found["evidence"][0]["previous"]["value"], "0.1040");
    assert_eq!(found["evidence"][0]["current"]["value"], "0.1100");
    let outdated = run(
        &ws,
        "claimReview",
        &json!({ "claimId": slope_claim, "stateHash": stale_hash }),
    );
    assert_eq!(outdated.unwrap_err().code, ws::Code::Conflict);

    let report = run(&ws, "impact", &json!({})).unwrap();
    let values = report["artifacts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["artifactId"] == "aerodynamics-values")
        .unwrap();
    assert_eq!(values["previous"]["available"], true, "{report}");
    let number = values["values"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["name"] == "LiftCurveSlope")
        .unwrap();
    assert_eq!(number["previous"], "0.1040");
    assert_eq!(number["difference"], 0.006);
    assert!(number["relativeDifference"].as_f64().unwrap() > 0.057);
    let uses: Vec<&str> = report["occurrences"]
        .as_array()
        .unwrap()
        .iter()
        .map(|o| o["kind"].as_str().unwrap())
        .collect();
    assert!(
        uses.contains(&"macro") && uses.contains(&"input"),
        "{uses:?}"
    );
    assert_eq!(report["sections"], json!(["Synthetic lift curve"]));
    assert_eq!(report["claims"][0]["claimId"], slope_claim.as_str());

    // Nothing was rewritten.
    assert_eq!(read(&ws, "manuscript/main.tex"), manuscript);
    assert_eq!(review(&ws, &slope_claim).unwrap()["state"], "reviewed");

    // Without the kept generation there is no previous value, and it says so.
    std::fs::remove_dir_all(ws.root().join(".litcius/history")).unwrap();
    let report = run(
        &ws,
        "impact",
        &json!({ "changed": ["aerodynamics-values"] }),
    )
    .unwrap();
    let first = &report["artifacts"][0];
    assert_eq!(
        first["previous"],
        json!({ "available": false, "reason": "notKept" })
    );
    let values = report["artifacts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["artifactId"] == "aerodynamics-values")
        .unwrap();
    assert!(values["values"][0].get("previous").is_none(), "{values}");
    assert!(values["values"][0].get("difference").is_none());

    // A renamed artifact is missing evidence until the claim is changed.
    let manifests = ws.root().join("results/manifests");
    let text = std::fs::read_to_string(manifests.join("lift-curve-figure.json")).unwrap();
    std::fs::write(
        manifests.join("renamed-figure.json"),
        text.replace("\"lift-curve-figure\"", "\"renamed-figure\""),
    )
    .unwrap();
    std::fs::remove_file(manifests.join("lift-curve-figure.json")).unwrap();
    let found = state_of(&ws, &figure);
    assert_eq!(found["state"], "evidenceMissing", "{found}");
    assert!(review(&ws, &figure).is_err());

    let audit = run(&ws, "audit", &json!({})).unwrap();
    let kinds: Vec<&str> = audit["events"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["kind"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["claimCreated", "claimCreated", "review", "review"]);
}

fn git(root: &Path, args: &[&str]) -> bool {
    Command::new("git")
        .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid"])
        .args(["-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"])
        .args(args)
        .current_dir(root)
        .output()
        .unwrap()
        .status
        .success()
}

#[test]
fn claims_and_reviews_from_two_sides_merge() {
    let (_tmp, ws) = example();
    let first = claim(&ws, CLAIM, slope());
    let root = ws.root().to_path_buf();
    assert!(git(&root, &["init", "-q", "-b", "main"]));
    assert!(git(&root, &["add", "-A"]) && git(&root, &["commit", "-qm", "base"]));

    assert!(git(&root, &["checkout", "-qb", "other"]));
    review(&ws, &first).unwrap();
    let second = claim(
        &ws,
        "\\input{results/tables/lift_coefficients.tex}",
        json!([{ "artifactId": "lift-table" }]),
    );
    assert!(git(&root, &["add", "-A"]) && git(&root, &["commit", "-qm", "theirs"]));

    assert!(git(&root, &["checkout", "-q", "main"]));
    review(&ws, &first).unwrap();
    let third = claim(
        &ws,
        "\\includegraphics{results/figures/lift_curve.pdf}",
        json!([{ "artifactId": "lift-curve-figure" }]),
    );
    assert!(git(&root, &["add", "-A"]) && git(&root, &["commit", "-qm", "ours"]));
    // The manuscript itself may conflict like any text; the records must not.
    git(&root, &["merge", "-q", "other"]);
    let status = Command::new("git")
        .args(["diff", "--name-only", "--diff-filter=U"])
        .current_dir(&root)
        .output()
        .unwrap();
    let conflicted = String::from_utf8_lossy(&status.stdout);
    assert!(!conflicted.contains(".litcius"), "{conflicted}");
    let all = run(&ws, "claims", &json!({})).unwrap();
    assert_eq!(all["problems"], json!([]));
    assert_eq!(all["claims"].as_array().unwrap().len(), 3, "{all}");
    for id in [&first, &second, &third] {
        assert!(all.to_string().contains(id.as_str()));
    }

    // A claim both sides edited ends with conflict markers: reported, not read.
    write(
        &ws,
        &format!(".litcius/claims/{first}.json"),
        "<<<<<<< ours\n{}\n=======\n{}\n>>>>>>> theirs\n",
    );
    let all = run(&ws, "claims", &json!({})).unwrap();
    assert_eq!(all["claims"].as_array().unwrap().len(), 2);
    assert_eq!(all["problems"].as_array().unwrap().len(), 1, "{all}");
}
