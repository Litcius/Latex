//! A stand-in worker that hangs, ignores cancel or dies.
mod common;
use common::*;

use std::time::{Duration, Instant};

use litcius_analysis::{Code, Runtime};
use serde_json::json;

const STAND_IN: &str = r#"
import json, sys, time, os
def send(m):
    sys.stdout.write(json.dumps(m) + "\n"); sys.stdout.flush()
for line in sys.stdin:
    r = json.loads(line)
    method, i = r["method"], r["id"]
    if method == "handshake":
        send({"id": i, "result": {"worker": {"name": "stand-in", "version": "0"}, "libraries": {}}})
    elif method == "dataset.open":
        import hashlib
        digest = "sha256:" + hashlib.sha256(open(r["params"]["path"], "rb").read()).hexdigest()
        send({"id": i, "result": {"datasetId": "d1", "sha256": digest, "rows": 1, "columns": [],
              "metadata": {"schemaVersion": "1.0", "columns": {}},
              "record": {"configuration": {"parameters": {}}, "libraries": {}}}})
    elif method == "dataset.close":
        send({"id": i, "result": {}})
    elif method == "analysis.regression":
        send({"event": "progress", "id": i, "stage": "fitting"})
        time.sleep(600)
    elif method == "pipeline.schema":
        send({"event": "progress", "id": i, "stage": "waiting"})
        time.sleep(600)
    elif method == "pipeline.validate":
        sys.stderr.write("stand-in is dying\n"); sys.stderr.flush()
        os._exit(7)
"#;

#[test]
fn hangs_are_killed_and_crashes_are_reported_and_recovered_from() {
    let Some(python) = python() else { return };
    let tmp = tempfile::tempdir().unwrap();
    std::fs::create_dir(tmp.path().join("litcius_worker")).unwrap();
    std::fs::write(tmp.path().join("litcius_worker/__main__.py"), STAND_IN).unwrap();
    std::fs::write(tmp.path().join("litcius_worker/__init__.py"), "").unwrap();
    let mut runtime = Runtime::new(tmp.path());
    runtime.python = Some(python);
    runtime.request_timeout = Duration::from_secs(2);
    runtime.cancel_grace = Duration::from_millis(500);
    let host = host(runtime);

    let started = Instant::now();
    let late = host.fail("analysisPipelineSchema", json!({}));
    assert_eq!(late.detail.unwrap()["reason"], "workerTimeout");
    assert!(started.elapsed() < Duration::from_secs(30));
    assert_eq!(host.events.lock().unwrap()[0]["stage"], "waiting");

    let crashed = host.fail("analysisPipelineValidate", json!({ "pipeline": {} }));
    assert_eq!(crashed.code, Code::Io);
    let detail = crashed.detail.unwrap();
    assert_eq!(detail["reason"], "workerCrashed");
    assert_eq!(detail["worker"]["exitStatus"], 7);
    assert!(detail["worker"]["stderr"]
        .as_str()
        .unwrap()
        .contains("stand-in is dying"));
    // The next request starts a new one.
    assert_eq!(host.run("analysisRuntime", json!({}))["available"], true);

    let cancelled = std::thread::scope(|scope| {
        let running = scope.spawn(|| {
            host.analysis
                .dispatch("analysisPipelineSchema", json!({ "requestId": "r" }))
        });
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(
            host.run("analysisCancel", json!({ "requestId": "r" }))["found"],
            true
        );
        running.join().unwrap()
    });
    assert_eq!(cancelled.unwrap_err().code, Code::Cancelled);
}

#[test]
fn a_cancelled_publication_leaves_nothing_behind() {
    let Some(python) = python() else { return };
    let tmp = tempfile::tempdir().unwrap();
    std::fs::create_dir(tmp.path().join("litcius_worker")).unwrap();
    std::fs::write(tmp.path().join("litcius_worker/__main__.py"), STAND_IN).unwrap();
    std::fs::write(tmp.path().join("litcius_worker/__init__.py"), "").unwrap();
    let data = tmp.path().join("data.csv");
    std::fs::write(&data, "x,y\n1,2\n").unwrap();
    let mut runtime = Runtime::new(tmp.path());
    runtime.python = Some(python);
    runtime.cancel_grace = Duration::from_millis(500);
    let host = host(runtime);
    let root = tmp.path().join("ws");
    let w = host.run("analysisCreate", json!({ "root": root }))["workspaceId"].clone();
    host.run(
        "analysisImport",
        json!({ "workspaceId": w, "path": data, "artifactId": "data" }),
    );

    let result = std::thread::scope(|scope| {
        let running = scope.spawn(|| {
            host.analysis.dispatch(
                "analysisPublish",
                json!({ "workspaceId": w, "requestId": "p", "datasetId": "data",
                        "outputId": "fit", "regression": { "model": "linear" } }),
            )
        });
        let waiting = Instant::now();
        while !host
            .events
            .lock()
            .unwrap()
            .iter()
            .any(|e| e["stage"] == "fitting")
        {
            assert!(waiting.elapsed() < Duration::from_secs(30));
            std::thread::sleep(Duration::from_millis(20));
        }
        // A run in progress shows as processing to other programs.
        let status = host.run("analysisStatus", json!({ "workspaceId": w }));
        assert_eq!(status["publicationPending"], false);
        host.run("analysisCancel", json!({ "requestId": "p" }));
        running.join().unwrap()
    });
    assert_eq!(result.unwrap_err().code, Code::Cancelled);
    assert!(!root.join("analysis/models/fit.json").exists());
    assert!(!root.join("results/manifests/fit-model.json").exists());
    assert!(!root.join(".litcius/runs/fit-model.failure.json").exists());
}

#[test]
fn a_missing_runtime_is_said_to_be_missing() {
    let host = host(Runtime::new(repo().join("worker")));
    let reply = host.run("analysisRuntime", json!({}));
    assert_eq!(reply["available"], false);
    assert_eq!(
        host.fail("analysisPipelineSchema", json!({})).code,
        Code::ToolMissing
    );
}

#[test]
fn recent_workspaces_and_the_chosen_interpreter_are_remembered() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path().join("data");
    let fresh = || {
        let analysis = litcius_analysis::Analysis::new(
            Runtime::new(repo().join("worker")),
            std::sync::Arc::new(|_: &'static str, _: serde_json::Value| {}),
        );
        analysis.with_data_dir(&data)
    };
    let host = fresh();
    let root = tmp.path().join("ws");
    host.dispatch("analysisCreate", json!({ "root": root, "name": "양력" }))
        .unwrap();
    let interpreter = tmp.path().join("python3");
    std::fs::write(&interpreter, "not really").unwrap();
    for refused in [
        json!(tmp.path().join("ws")),
        json!("python3"),
        json!(data.join("recent.json")),
    ] {
        let error = host
            .dispatch("analysisSetPython", json!({ "path": refused }))
            .unwrap_err();
        assert_eq!(error.code, Code::InvalidInput);
    }
    let reply = host
        .dispatch("analysisSetPython", json!({ "path": interpreter }))
        .unwrap();
    assert_eq!(
        (&reply["source"], &reply["available"]),
        (&json!("chosen"), &json!(false))
    );

    let host = fresh();
    let recent = host.dispatch("analysisRecent", json!({})).unwrap();
    assert_eq!(recent[0]["name"], "양력");
    let reply = host.dispatch("analysisRuntime", json!({})).unwrap();
    assert_eq!(reply["python"], json!(interpreter));
    let left = host
        .dispatch("analysisRemoveRecent", json!({ "root": recent[0]["root"] }))
        .unwrap();
    assert_eq!(left, json!([]));
}
