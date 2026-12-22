#![allow(dead_code)]
use litcius_workspace::*;
use std::path::{Path, PathBuf};

pub fn protocol() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../protocol")
}

pub fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            std::fs::copy(entry.path(), target).unwrap();
        }
    }
}

pub fn example() -> tempfile::TempDir {
    let tmp = tempfile::tempdir().unwrap();
    copy_dir(
        &protocol().join("fixtures/aerodynamics-synthetic"),
        tmp.path(),
    );
    tmp
}

pub fn put(root: &Path, rel: &str, text: &str) {
    let path = root.join(rel);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

pub fn get(root: &Path, rel: &str) -> Option<String> {
    std::fs::read_to_string(root.join(rel)).ok()
}

pub fn manifest(id: &str, kind: &str, path: &str, deps: &[&str]) -> Manifest {
    let mut m = Manifest::new(id, kind, path);
    m.dependencies = deps.iter().map(|d| d.to_string()).collect();
    m.generation = (!deps.is_empty()).then(|| Generation {
        generator: Some(Generator {
            name: "test".into(),
            ..Default::default()
        }),
        ..Default::default()
    });
    m
}

/// A workspace with a registered source file `data.csv`.
pub fn small() -> (tempfile::TempDir, Workspace) {
    let tmp = tempfile::tempdir().unwrap();
    let ws = Workspace::init(tmp.path(), WorkspaceConfig::default()).unwrap();
    put(tmp.path(), "data.csv", "x,y\n1,2\n");
    ws.register(manifest("data", "rawDataset", "data.csv", &[]))
        .unwrap();
    (tmp, ws)
}

pub fn run(ws: &Workspace, outputs: &[(Manifest, &str)]) -> Result<String> {
    let publication = ws.begin(outputs.iter().map(|(m, _)| m.clone()).collect())?;
    for (m, text) in outputs {
        publication.stage(&m.artifact_id, text.as_bytes())?;
    }
    publication.commit()
}

pub fn state(ws: &Workspace, id: &str) -> State {
    ws.status().unwrap().artifacts[id].state
}
