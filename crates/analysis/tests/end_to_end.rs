//! The synthetic aerodynamic data from import to a compiled manuscript.
mod common;
use common::*;

use std::path::Path;
use std::process::Command;

use litcius_analysis::{Code, Runtime};
use litcius_workspace::{DeclaredDependencies, Edge, Manifest, Workspace};
use serde_json::{json, Value};

fn tex() -> bool {
    let found = Command::new("pdflatex")
        .arg("-version")
        .output()
        .is_ok_and(|o| o.status.success());
    if !found {
        assert!(
            std::env::var("LITCIUS_REQUIRE_TEX").as_deref() != Ok("1"),
            "LITCIUS_REQUIRE_TEX=1 but pdflatex is missing"
        );
    }
    found
}

fn compile(root: &Path) {
    if !tex() {
        return;
    }
    let out = Command::new("pdflatex")
        .args(["-interaction=nonstopmode", "-halt-on-error"])
        .arg("-output-directory=manuscript")
        .arg("manuscript/main.tex")
        .current_dir(root)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stdout)
    );
}

fn read(root: &Path, rel: &str) -> String {
    std::fs::read_to_string(root.join(rel)).unwrap_or_else(|e| panic!("{rel}: {e}"))
}

fn values(root: &Path) -> Value {
    let set: Value =
        serde_json::from_str(&read(root, "results/values/aerodynamics.values.json")).unwrap();
    set["values"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| (v["name"].as_str().unwrap().to_string(), v["value"].clone()))
        .collect::<serde_json::Map<_, _>>()
        .into()
}

#[test]
fn import_process_publish_change_and_regenerate() {
    let Some(python) = python() else { return };
    let mut runtime = Runtime::new(repo().join("worker"));
    runtime.python = Some(python);
    let host = host(runtime);
    assert_eq!(host.run("analysisRuntime", json!({}))["available"], true);

    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("ws");
    let original = tmp.path().join("wind_tunnel.csv");
    std::fs::copy(fixture("data/raw/wind_tunnel.csv"), &original).unwrap();
    let raw = std::fs::read(&original).unwrap();

    let opened = host.run(
        "analysisCreate",
        json!({ "root": root, "name": "SYNTHETIC" }),
    );
    let w = opened["workspaceId"].as_str().unwrap().to_string();
    let at = |mut args: Value| {
        args["workspaceId"] = json!(w);
        args
    };

    let preview = host.run("analysisImportPreview", json!({ "path": original }));
    assert_eq!(preview["rows"], 25);
    let metadata: Value =
        serde_json::from_str(&read(&fixture(""), "data/metadata/wind_tunnel.json")).unwrap();
    let import = json!({
        "path": original, "artifactId": "wind-tunnel-dataset", "metadata": metadata,
        "options": preview["options"],
    });
    let imported = host.run("analysisImport", at(import.clone()));
    assert_eq!(imported["path"], "data/raw/wind_tunnel.csv");
    assert_eq!(host.fail("analysisImport", at(import)).code, Code::Exists);
    let page = host.run(
        "analysisPage",
        at(json!({ "artifactId": "wind-tunnel-dataset", "limit": 2 })),
    );
    assert_eq!(
        (
            page["total"].as_u64(),
            page["rows"].as_array().unwrap().len()
        ),
        (Some(25), 2)
    );
    let info = host.run(
        "analysisMetadata",
        at(json!({ "artifactId": "wind-tunnel-dataset" })),
    );
    assert_eq!(info["columns"][0]["unit"], "deg");

    let pipeline: Value = serde_json::from_str(&read(
        &fixture(""),
        "analysis/pipelines/lift_regression.json",
    ))
    .unwrap();
    host.run(
        "analysisPipelineSave",
        at(json!({ "artifactId": "lift-regression-analysis", "pipeline": pipeline })),
    );
    let run = host.run(
        "analysisRunPipeline",
        at(json!({
            "datasetId": "wind-tunnel-dataset", "pipelineId": "lift-regression-analysis",
            "outputId": "linear-range",
        })),
    );
    assert_eq!(run["result"]["rows"], 21);
    assert_eq!(
        read(&root, "data/processed/linear-range.csv"),
        read(&fixture(""), "data/processed/wind_tunnel_linear.csv")
    );

    let regression = json!({ "model": "linear", "y": "cl", "x": "alpha_deg" });
    let requests = json!([
        { "quantity": "coefficient:alpha_deg", "name": "LiftCurveSlope", "digits": 4,
          "uncertaintyDigits": 2 },
        { "quantity": "coefficient:intercept", "name": "LiftIntercept", "digits": 4 },
        { "quantity": "rSquared", "name": "LiftRegressionRSquared", "digits": 4 },
        { "quantity": "n", "name": "ExperimentalSampleCount" },
    ]);
    let fit = host.run(
        "analysisRegression",
        at(json!({ "datasetId": "linear-range", "regression": regression })),
    );
    assert_eq!(fit["n"], 21);
    let publication = json!({
        "datasetId": "linear-range", "outputId": "aerodynamics",
        "regression": regression, "values": requests,
    });
    let preview = host.run("analysisPublishPreview", at(publication.clone()));
    assert!(!root.join("results/values/aerodynamics.tex").exists());
    assert_eq!(preview["files"][2]["exists"], false);
    let drawn = host.run(
        "analysisRegression",
        at(json!({ "datasetId": "linear-range", "regression": regression, "residuals": true })),
    );
    assert_eq!(drawn["residuals"]["total"], 21, "{drawn}");
    assert_eq!(drawn["residuals"]["rows"][0]["x"][0], "-4.0");
    assert!(drawn["residuals"]["rows"][20]["residual"].is_string());
    host.run("analysisPublish", at(publication));
    let written = host.run(
        "analysisRead",
        at(json!({ "artifactId": "aerodynamics-macros" })),
    );
    assert_eq!(written["text"], preview["files"][2]["text"]);
    assert_eq!(
        host.fail(
            "analysisRead",
            at(json!({ "artifactId": "wind-tunnel-dataset" }))
        )
        .code,
        Code::InvalidInput
    );
    let before = values(&root);
    assert_eq!(before["ExperimentalSampleCount"], "21");
    let macros = read(&root, "results/values/aerodynamics.tex");
    assert!(
        macros.contains("\\newcommand{\\LiftCurveSlopeUnit}{deg\\textsuperscript{\\textminus{}1}}")
    );

    // The manuscript and its hand-made table and figure, from the fixture.
    let ws = Workspace::open(&root).unwrap();
    for (rel, id, kind) in [
        ("manuscript/main.tex", "manuscript", "manuscript"),
        (
            "results/tables/lift_coefficients.tex",
            "lift-table",
            "table",
        ),
        (
            "results/figures/lift_curve.pdf",
            "lift-curve-figure",
            "figure",
        ),
    ] {
        std::fs::create_dir_all(root.join(rel).parent().unwrap()).unwrap();
        std::fs::copy(fixture(rel), root.join(rel)).unwrap();
        ws.register(Manifest::new(id, kind, rel)).unwrap();
    }
    let mut declared = DeclaredDependencies::default();
    declared.edges.push(Edge {
        dependency: "aerodynamics-macros".into(),
        dependent: "manuscript".into(),
        extra: Default::default(),
    });
    ws.save_declared_dependencies(&declared, None).unwrap();
    compile(&root);

    for id in ["linear-range", "aerodynamics-values", "aerodynamics-macros"] {
        assert_eq!(host.state(&w, id), "current", "{id}");
    }
    let nothing = host.run("analysisRegenerate", at(json!({})));
    assert_eq!(nothing["regenerated"], json!([]), "{nothing}");

    // A new version of the raw data: one measured value changed.
    let text = String::from_utf8(raw.clone()).unwrap();
    let row = text.lines().find(|l| l.starts_with("0.0,")).unwrap();
    let changed = text.replace(row, "0.0,0.2500");
    assert_ne!(changed, text);
    let second = tmp.path().join("second/wind_tunnel.csv");
    std::fs::create_dir_all(second.parent().unwrap()).unwrap();
    std::fs::write(&second, changed).unwrap();
    let updated = host.run(
        "analysisImport",
        at(json!({ "path": second, "artifactId": "wind-tunnel-dataset", "newVersion": true })),
    );
    assert_eq!(updated["path"], "data/raw/wind_tunnel.v2.csv");
    assert_eq!(std::fs::read(&original).unwrap(), raw);
    assert_eq!(
        std::fs::read(root.join("data/raw/wind_tunnel.csv")).unwrap(),
        raw
    );
    for id in [
        "linear-range",
        "aerodynamics-values",
        "aerodynamics-macros",
        "manuscript",
    ] {
        assert_eq!(host.state(&w, id), "stale", "{id}");
    }

    // A pipeline that no longer runs fails and leaves the previous results.
    let processed = read(&root, "data/processed/linear-range.csv");
    let broken = json!({ "schemaVersion": "1.0",
                         "steps": [{ "op": "filter", "where": "no_such_column > 0" }] });
    host.run(
        "analysisPipelineSave",
        at(json!({ "artifactId": "lift-regression-analysis", "pipeline": broken })),
    );
    let report = host.run("analysisRegenerate", at(json!({})));
    assert_eq!(report["failed"].as_array().unwrap().len(), 1, "{report}");
    assert_eq!(host.state(&w, "linear-range"), "failed");
    assert_eq!(read(&root, "data/processed/linear-range.csv"), processed);
    assert_eq!(values(&root), before);
    assert!(report["skipped"]
        .as_array()
        .unwrap()
        .iter()
        .any(|s| s["artifactId"] == "aerodynamics-values"));

    host.run(
        "analysisPipelineSave",
        at(json!({ "artifactId": "lift-regression-analysis", "pipeline": pipeline })),
    );
    let report = host.run("analysisRegenerate", at(json!({})));
    assert_eq!(report["failed"], json!([]), "{report}");
    for id in [
        "linear-range",
        "linear-range-metadata",
        "aerodynamics-model",
        "aerodynamics-values",
        "aerodynamics-macros",
    ] {
        assert_eq!(host.state(&w, id), "current", "{id}");
        assert!(
            report["regenerated"]
                .as_array()
                .unwrap()
                .contains(&json!(id)),
            "{report}"
        );
    }
    let after = values(&root);
    assert_ne!(after["LiftIntercept"], before["LiftIntercept"]);
    assert_eq!(after["ExperimentalSampleCount"], "21");
    // Hand-made files are reported, never rewritten.
    assert_eq!(host.state(&w, "manuscript"), "unknown");
    compile(&root);

    // A file changed by hand is not overwritten without saying so.
    std::fs::write(root.join("results/values/aerodynamics.tex"), "% mine\n").unwrap();
    let refused = host.fail(
        "analysisRegenerate",
        at(json!({ "artifactId": "aerodynamics-values" })),
    );
    assert_eq!(refused.code, Code::Conflict, "{refused}");
    assert_eq!(read(&root, "results/values/aerodynamics.tex"), "% mine\n");

    // Descriptions of columns are inputs too.
    let mut described = metadata.clone();
    described["columns"]["cl"]["description"] = json!("lift coefficient");
    host.run(
        "analysisSetMetadata",
        at(json!({ "artifactId": "wind-tunnel-dataset", "metadata": described })),
    );
    assert_eq!(host.state(&w, "linear-range"), "stale");
    let summary = host.run(
        "analysisDescribe",
        at(json!({ "datasetId": "wind-tunnel-dataset", "columns": ["cl"] })),
    );
    assert_eq!(summary["columns"][0]["n"], 25, "{summary}");

    // A file already in the workspace is registered where it is.
    std::fs::write(root.join("data/raw/kept.csv"), "a,b\n1,2\n3,4\n").unwrap();
    let kept = host.run(
        "analysisImport",
        at(
            json!({ "path": root.join("data/raw/kept.csv"), "artifactId": "kept",
                   "mode": "register", "acceptProposals": true }),
        ),
    );
    assert_eq!(kept["path"], "data/raw/kept.csv");
    let outside = host.fail(
        "analysisImport",
        at(json!({ "path": original, "artifactId": "outside", "mode": "register" })),
    );
    assert_eq!(outside.code, Code::InvalidInput);

    // An editor holding an old copy of the pipeline does not overwrite it.
    let loaded = host.run(
        "analysisPipelineGet",
        at(json!({ "artifactId": "lift-regression-analysis" })),
    );
    assert_eq!(loaded["pipeline"], pipeline);
    let stale = host.fail(
        "analysisPipelineSave",
        at(json!({ "artifactId": "lift-regression-analysis", "pipeline": broken,
                   "baseHash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" })),
    );
    assert_eq!(stale.code, Code::Conflict);

    // Reopening another time sees the same recorded jobs.
    let again = host.run("analysisOpen", json!({ "root": root }));
    assert_eq!(again["workspaceId"], w.as_str());
}
