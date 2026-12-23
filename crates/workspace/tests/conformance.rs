//! The schemas and the library agree on every fixture.
mod common;
use common::*;
use litcius_workspace::*;
use std::path::PathBuf;

const SCHEMAS: [&str; 9] = [
    "claim",
    "audit-event",
    "metadata",
    "pipeline",
    "workspace",
    "artifact-manifest",
    "dependencies",
    "settings",
    "values",
];

fn schema(name: &str) -> serde_json::Value {
    let path = protocol().join(format!("schemas/v1/{name}.schema.json"));
    serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
}

fn rust_accepts(name: &str, bytes: &[u8]) -> Result<Vec<u8>> {
    fn round<T: Document>(bytes: &[u8]) -> Result<Vec<u8>> {
        let value = T::from_json(bytes)?;
        match value.to_json() {
            Err(e) if e.code == Code::Unsupported => Ok(Vec::new()),
            other => other,
        }
    }
    match name {
        "workspace" => round::<WorkspaceConfig>(bytes),
        "artifact-manifest" => round::<Manifest>(bytes),
        "dependencies" => round::<DeclaredDependencies>(bytes),
        "settings" => round::<Settings>(bytes),
        "claim" => round::<Claim>(bytes),
        "audit-event" => round::<AuditEvent>(bytes),
        "metadata" => round::<DatasetMetadata>(bytes),
        _ => round::<ValueSet>(bytes),
    }
}

fn fixtures(kind: &str, name: &str) -> Vec<PathBuf> {
    let dir = protocol().join(format!("fixtures/{kind}/{name}"));
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|d| d.map(|e| e.unwrap().path()).collect())
        .unwrap_or_default();
    out.sort();
    out
}

#[test]
fn schemas_and_library_agree_on_every_fixture() {
    let mut count = 0;
    for name in SCHEMAS {
        let validator = jsonschema::draft202012::new(&schema(name)).unwrap();
        for (kind, by_schema, by_rust) in [
            ("valid", true, true),
            ("invalid", false, false),
            ("semantic-invalid", true, false),
        ] {
            for path in fixtures(kind, name) {
                let bytes = std::fs::read(&path).unwrap();
                let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                assert_eq!(validator.is_valid(&doc), by_schema, "schema: {path:?}");
                // Pipelines are checked by the schema and the worker only.
                if name == "pipeline" {
                    continue;
                }
                let result = rust_accepts(name, &bytes);
                assert_eq!(result.is_ok(), by_rust, "library: {path:?} {result:?}");
                // Nothing is lost or added by a read and write.
                if let Some(written) = result.ok().filter(|w| !w.is_empty()) {
                    let mut back: serde_json::Value = serde_json::from_slice(&written).unwrap();
                    if doc.get("dependencies").is_none() && name == "artifact-manifest" {
                        back.as_object_mut().unwrap().remove("dependencies");
                    }
                    if name == "workspace" && doc.get("directories").is_none() {
                        back.as_object_mut().unwrap().remove("directories");
                    }
                    if name != "workspace" || doc.get("directories").is_none() {
                        assert_eq!(back, doc, "round trip: {path:?}");
                    } else {
                        assert_eq!(back["futureKey"], doc["futureKey"]);
                    }
                }
                count += 1;
            }
        }
    }
    assert!(count > 50, "{count}");
}

#[test]
fn reserved_names_match_the_schema() {
    let list = &schema("values")["properties"]["values"]["items"]["properties"]["name"]["not"];
    assert_eq!(list["enum"], serde_json::json!(RESERVED_MACROS));
}

#[test]
fn the_pipeline_schema_is_the_workers() {
    let path = protocol().join("../worker/litcius_worker/pipeline.schema.json");
    let mut worker: serde_json::Value =
        serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let ours = schema("pipeline");
    for key in ["$id", "title"] {
        worker[key] = ours[key].clone();
    }
    assert_eq!(worker, ours);
    let example = protocol().join("fixtures/aerodynamics-synthetic/analysis/pipelines");
    let bytes = std::fs::read(example.join("lift_regression.json")).unwrap();
    let doc = serde_json::from_slice(&bytes).unwrap();
    let validator = jsonschema::draft202012::new(&ours).unwrap();
    assert!(validator.is_valid(&doc));
}

#[test]
fn the_example_workspace_is_consistent() {
    let tmp = example();
    let ws = Workspace::open(tmp.path()).unwrap();
    let report = ws.status().unwrap();
    assert!(report.problems.is_empty(), "{:?}", report.problems);
    for (id, status) in &report.artifacts {
        // A hand-written manuscript records nothing about what it was checked against.
        let expected = if id == "manuscript" {
            State::Unknown
        } else {
            State::Current
        };
        assert_eq!(status.state, expected, "{id}: {:?}", status.reasons);
    }
    for (rel, schema_name) in [
        (".litcius/workspace.json", "workspace"),
        ("data/metadata/wind_tunnel.json", "metadata"),
        (".litcius/dependencies.json", "dependencies"),
        ("results/values/aerodynamics.values.json", "values"),
    ] {
        let bytes = std::fs::read(tmp.path().join(rel)).unwrap();
        assert_eq!(rust_accepts(schema_name, &bytes).unwrap(), bytes, "{rel}");
    }
    for (id, m) in ws.load().unwrap().artifacts {
        let bytes = m.value.to_json().unwrap();
        let on_disk = std::fs::read(tmp.path().join(format!("results/manifests/{id}.json")));
        assert_eq!(bytes, on_disk.unwrap(), "{id} is canonical");
    }
    let set = ValueSet::from_json(
        get(tmp.path(), "results/values/aerodynamics.values.json")
            .unwrap()
            .as_bytes(),
    )
    .unwrap();
    assert_eq!(
        set.to_latex("results/values/aerodynamics.tex").unwrap(),
        get(tmp.path(), "results/values/aerodynamics.tex").unwrap()
    );
}

#[test]
fn a_changed_dataset_makes_dependents_stale_in_order() {
    let tmp = example();
    let ws = Workspace::open(tmp.path()).unwrap();
    let data = get(tmp.path(), "data/raw/wind_tunnel.csv").unwrap();
    put(
        tmp.path(),
        "data/raw/wind_tunnel.csv",
        &data.replace("-4.0", "-4.1"),
    );
    let report = ws.status().unwrap();
    let state = |id: &str| report.artifacts[id].state;
    assert_eq!(state("wind-tunnel-dataset"), State::Current);
    assert_eq!(state("lift-regression-analysis"), State::Current);
    for id in [
        "linear-range-dataset",
        "aerodynamics-values",
        "aerodynamics-macros",
        "lift-table",
        "lift-curve-figure",
        "manuscript",
    ] {
        assert_eq!(state(id), State::Stale, "{id}");
    }
    let order = report.to_regenerate().unwrap();
    let at = |id: &str| order.iter().position(|x| x == id).unwrap();
    assert!(at("linear-range-dataset") < at("aerodynamics-values"));
    assert!(at("aerodynamics-values") < at("aerodynamics-macros"));
    assert!(at("lift-curve-figure") < at("manuscript"));
}
