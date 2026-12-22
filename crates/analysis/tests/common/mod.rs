#![allow(dead_code)]
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use litcius_analysis::{Analysis, Error, Runtime};
use serde_json::{json, Value};

pub fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

pub fn fixture(rel: &str) -> PathBuf {
    repo()
        .join("protocol/fixtures/aerodynamics-synthetic")
        .join(rel)
}

/// The interpreter named by `LITCIUS_PYTHON`, or `None` after saying loudly
/// that the test did nothing.
pub fn python() -> Option<PathBuf> {
    match std::env::var_os("LITCIUS_PYTHON") {
        Some(p) => Some(PathBuf::from(p)),
        None => {
            assert!(
                std::env::var("LITCIUS_REQUIRE_PYTHON").as_deref() != Ok("1"),
                "LITCIUS_REQUIRE_PYTHON=1 but LITCIUS_PYTHON is not set"
            );
            // Written past the test harness's capture, so that it is seen.
            use std::io::Write;
            let _ = writeln!(
                std::io::stderr(),
                "SKIPPED: set LITCIUS_PYTHON to a Python with the worker's requirements"
            );
            None
        }
    }
}

pub struct Host {
    pub analysis: Analysis,
    pub events: Arc<Mutex<Vec<Value>>>,
}

pub fn host(runtime: Runtime) -> Host {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let sink = events.clone();
    let analysis = Analysis::new(
        runtime,
        Arc::new(move |_: &'static str, payload: Value| sink.lock().unwrap().push(payload)),
    );
    Host { analysis, events }
}

impl Host {
    pub fn run(&self, name: &str, args: Value) -> Value {
        self.analysis
            .dispatch(name, args)
            .unwrap_or_else(|e| panic!("{name}: {e} {:?}", e.detail))
    }

    pub fn fail(&self, name: &str, args: Value) -> Error {
        match self.analysis.dispatch(name, args) {
            Ok(v) => panic!("{name} succeeded: {v}"),
            Err(e) => e,
        }
    }

    pub fn state(&self, workspace: &str, id: &str) -> String {
        let status = self.run("analysisStatus", json!({ "workspaceId": workspace }));
        let found = status["artifacts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["artifactId"] == id);
        found.map_or("absent".into(), |a| a["state"].as_str().unwrap().into())
    }
}
