//! A snapshot's analyses run again elsewhere; the workspace keeps its results.
mod common;
use common::*;

use litcius_analysis::Runtime;
use serde_json::json;

#[test]
fn a_snapshot_reproduces_without_touching_the_results() {
    let Some(python) = python() else { return };
    let mut runtime = Runtime::new(repo().join("worker"));
    runtime.python = Some(python);
    let host = host(runtime);
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("ws");
    let opened = host.run(
        "analysisCreate",
        json!({ "root": root, "name": "SYNTHETIC" }),
    );
    let w = opened["workspaceId"].as_str().unwrap().to_string();
    let source = tmp.path().join("data.csv");
    std::fs::write(&source, "x,y\n1,2.1\n2,3.9\n3,6.2\n4,7.8\n").unwrap();
    host.run(
        "analysisImport",
        json!({ "workspaceId": w, "path": source, "artifactId": "data" }),
    );
    host.run(
        "analysisPublish",
        json!({ "workspaceId": w, "datasetId": "data", "outputId": "line",
                "regression": { "model": "linear", "y": "y", "x": "x" },
                "values": [{ "quantity": "coefficient:x", "name": "Slope", "digits": 4 }] }),
    );
    let ws = litcius_workspace::Workspace::open(&root).unwrap();
    litcius_publish::run(&ws, "snapshotCreate", &json!({ "name": "v1" })).unwrap();
    let values = root.join("results/values/line.values.json");
    let kept = std::fs::read(&values).unwrap();

    let report = host.run(
        "analysisReproduce",
        json!({ "workspaceId": w, "name": "v1" }),
    );
    assert!(
        ["bitwise", "numerical"].contains(&report["classification"].as_str().unwrap()),
        "{report:#}"
    );
    assert_eq!(std::fs::read(&values).unwrap(), kept);
}
