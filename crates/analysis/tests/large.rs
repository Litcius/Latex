//! A table above the confirmation threshold, through import, processing and reopening.
mod common;
use common::*;

use litcius_analysis::Runtime;
use serde_json::json;

#[test]
fn a_large_table_is_confirmed_once_and_reopens() {
    let Some(python) = python() else { return };
    let mut runtime = Runtime::new(repo().join("worker"));
    runtime.python = Some(python);
    let first = host(runtime.clone());

    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("ws");
    let original = tmp.path().join("large.csv");
    let rows = 1_000_001_u64;
    std::fs::write(&original, format!("a,b\n{}", "1,2\n".repeat(rows as usize))).unwrap();

    let opened = first.run(
        "analysisCreate",
        json!({ "root": root, "name": "SYNTHETIC" }),
    );
    let w = opened["workspaceId"].as_str().unwrap().to_string();

    let refused = first.fail("analysisImportPreview", json!({ "path": original }));
    let detail = refused.detail.unwrap();
    assert_eq!(detail["workerCode"], "limit.table", "{detail}");
    assert_eq!(detail["confirmable"], true);
    assert_eq!(detail["cells"], rows * 2);
    let preview = first.run(
        "analysisImportPreview",
        json!({ "path": original, "acceptCells": rows * 2 }),
    );
    let import = json!({
        "workspaceId": w, "path": original, "artifactId": "large", "options": preview["options"],
    });
    assert!(first
        .fail("analysisImport", import.clone())
        .detail
        .is_some());
    assert!(!root.join("data/raw/large.csv").exists());
    let mut confirmed = import;
    confirmed["acceptCells"] = (rows * 2).into();
    first.run("analysisImport", confirmed);

    first.run(
        "analysisPipelineSave",
        json!({ "workspaceId": w, "artifactId": "same", "pipeline": {
            "schemaVersion": "1.0", "steps": [],
        } }),
    );
    first.run(
        "analysisRunPipeline",
        json!({ "workspaceId": w, "datasetId": "large", "pipelineId": "same", "outputId": "copy" }),
    );
    drop(first);

    // Another machine, without this one's confirmations, asks again.
    let second = host(runtime);
    let opened = second.run("analysisOpen", json!({ "root": root }));
    let w = opened["workspaceId"].clone();
    let page = json!({ "workspaceId": w, "artifactId": "copy", "limit": 1 });
    let detail = second.fail("analysisPage", page.clone()).detail.unwrap();
    assert_eq!(detail["artifactId"], "copy", "{detail}");
    second.run(
        "analysisAcceptLarge",
        json!({ "workspaceId": w, "artifactId": "copy", "acceptCells": detail["cells"] }),
    );
    assert_eq!(second.run("analysisPage", page)["total"], rows);
}
