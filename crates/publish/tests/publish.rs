use std::path::Path;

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

fn edit(path: &Path, from: &str, to: &str) {
    let text = std::fs::read_to_string(path).unwrap();
    assert!(text.contains(from), "{text}");
    std::fs::write(path, text.replacen(from, to, 1)).unwrap();
}

/// Data loss, a wrong diff and tampering, once each.
#[test]
fn a_snapshot_stays_shows_what_changed_and_shows_tampering() {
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
    let run = |op: &str, args: Value| litcius_publish::run(&workspace, op, &args);

    run("snapshotCreate", json!({ "name": "v1" })).unwrap();
    assert!(run("snapshotCreate", json!({ "name": "v1" })).is_err());
    let data = root.join("data/raw/wind_tunnel.csv");
    let kept = root.join("snapshots/v1/files/data/raw/wind_tunnel.csv");
    let original = std::fs::read(&data).unwrap();
    let text = String::from_utf8(original.clone()).unwrap();
    let second = text.lines().nth(1).unwrap();
    edit(&data, second, &format!("{second}9"));
    edit(
        &root.join("results/values/aerodynamics.values.json"),
        "0.1040",
        "0.1050",
    );

    let diff = run("diff", json!({ "from": "v1" })).unwrap();
    assert_eq!(
        diff["datasets"][0]["detail"]["examples"][0]["row"], 1,
        "{diff}"
    );
    let result = &diff["results"][0];
    assert_eq!(result["name"], "LiftCurveSlope", "{diff}");
    assert_eq!(result["difference"], 0.001);
    assert_eq!(result["cause"], "data", "{diff}");
    assert_eq!(std::fs::read(&kept).unwrap(), original);

    // Restoring never touches the workspace.
    assert!(run(
        "snapshotRestore",
        json!({ "name": "v1", "destination": root })
    )
    .is_err());
    let elsewhere = tmp.path().join("restored");
    run(
        "snapshotRestore",
        json!({ "name": "v1", "destination": elsewhere }),
    )
    .unwrap();
    assert_eq!(
        std::fs::read(elsewhere.join("data/raw/wind_tunnel.csv")).unwrap(),
        original
    );
    assert_ne!(std::fs::read(&data).unwrap(), original);

    assert_eq!(
        run("snapshotVerify", json!({ "name": "v1" })).unwrap()["intact"],
        true
    );
    std::fs::write(&kept, "tampered").unwrap();
    let checked = run("snapshotVerify", json!({ "name": "v1" })).unwrap();
    assert_eq!(checked["intact"], false);
    assert_eq!(checked["problems"][0]["problem"], "changed", "{checked}");
    let report = run("validate", json!({})).unwrap();
    assert_eq!(report["ready"], false);
    let codes: Vec<&Value> = report["issues"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| &i["code"])
        .collect();
    assert!(
        codes.contains(&&json!("snapshot")) && codes.contains(&&json!("stale")),
        "{report:#}"
    );
}
