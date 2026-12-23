//! Fits, tests, tables and figures: published, compiled and regenerated.
mod common;
use common::*;

use std::process::Command;

use litcius_analysis::{Code, Runtime};
use serde_json::{json, Value};

#[test]
fn fits_tests_tables_and_figures() {
    let Some(python) = python() else { return };
    let mut runtime = Runtime::new(repo().join("worker"));
    runtime.python = Some(python);
    let host = host(runtime);
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("ws");
    let w = host.run("analysisCreate", json!({ "root": root }))["workspaceId"]
        .as_str()
        .unwrap()
        .to_string();
    let at = |mut args: Value| {
        args["workspaceId"] = json!(w);
        args
    };

    // Rows left out on import stay left out whenever the file is read again.
    let source = tmp.path().join("decay.csv");
    let rows =
        "t,signal,group_[a]\n1,5.0,a\n2,3.1,a\n3,1.8,a\n4,9,9,9\n5,0.7,b\n6,0.40,b\n7,0.26,b\n";
    std::fs::write(&source, rows).unwrap();
    let import = json!({
        "path": source, "artifactId": "decay", "acceptProposals": true,
        "options": { "badRows": "exclude" },
    });
    assert_eq!(host.run("analysisImport", at(import))["rows"], 6);
    let page = host.run("analysisPage", at(json!({ "artifactId": "decay" })));
    assert_eq!(page["total"], 6);

    // Metadata edits from an old copy are refused.
    let info = host.run("analysisMetadata", at(json!({ "artifactId": "decay" })));
    let metadata = json!({ "columns": { "t": { "unit": "s" } } });
    let edit =
        |hash: &Value| at(json!({ "artifactId": "decay", "metadata": metadata, "baseHash": hash }));
    let saved = host.run("analysisSetMetadata", edit(&info["hash"]));
    assert_ne!(saved["hash"], info["hash"]);
    assert_eq!(
        host.fail("analysisSetMetadata", edit(&info["hash"])).code,
        Code::Conflict
    );

    let fit = json!({ "model": "exponential", "y": "signal", "x": "t" });
    let found = host.run(
        "analysisFit",
        at(json!({ "datasetId": "decay", "fit": fit, "residuals": true })),
    );
    assert_eq!(found["residuals"]["total"], 6, "{found}");
    host.run(
        "analysisPublish",
        at(json!({
            "datasetId": "decay", "outputId": "lifetime", "fit": fit,
            "values": [{ "quantity": "coefficient:b", "name": "DecayRate", "digits": 3 }],
        })),
    );

    let test = json!({ "test": "t_two_sample", "column": "signal", "group": "group_[a]" });
    let tried = host.run(
        "analysisTest",
        at(json!({ "datasetId": "decay", "test": test })),
    );
    assert!(tried["quantities"][0]["value"].is_number(), "{tried}");
    host.run(
        "analysisPublish",
        at(json!({
            "datasetId": "decay", "outputId": "groups", "test": test,
            "values": [{ "quantity": "pValue", "name": "GroupPValue", "digits": 2 }],
        })),
    );
    let both = at(json!({ "datasetId": "decay", "outputId": "x", "fit": fit, "test": test }));
    assert_eq!(host.fail("analysisPublish", both).code, Code::InvalidInput);

    let tables = [
        ("raw-table", json!({ "kind": "rows" }), json!({})),
        (
            "summary-table",
            json!({ "kind": "describe", "columns": ["t", "signal"] }),
            json!({ "siunitx": true, "caption": "50% of it", "label": "tab:summary" }),
        ),
        (
            "correlation-table",
            json!({ "kind": "correlation", "columns": ["t", "signal"] }),
            json!({ "style": "plain" }),
        ),
        (
            "fit-table",
            json!({ "kind": "fit", "model": "exponential", "y": "signal", "x": "t" }),
            json!({ "digits": 3 }),
        ),
        (
            "test-table",
            test_content(&test),
            json!({ "siunitx": true }),
        ),
    ];
    let mut document = String::from(
        "\\documentclass{article}\n\\usepackage{booktabs}\n\\usepackage{siunitx}\n\
         \\usepackage{graphicx}\n\\begin{document}\n\
         \\input{results/values/lifetime.tex}\\input{results/values/groups.tex}\n\
         \\DecayRate, \\GroupPValue\n\n",
    );
    for (id, content, layout) in tables {
        let request = at(json!({
            "datasetId": "decay", "outputId": id, "content": content, "layout": layout,
        }));
        let preview = host.run("analysisTablePreview", request.clone());
        host.run("analysisPublishTable", request);
        let written = host.run("analysisRead", at(json!({ "artifactId": id })));
        assert_eq!(written["text"], preview["files"][0]["text"], "{id}");
        document += &format!("\\input{{results/tables/{id}.tex}}\n\n");
    }

    let config = json!({
        "schemaVersion": "1.0", "size": { "width": 80, "height": 60 },
        "panels": [{ "series": [{ "type": "scatter", "data": "d", "x": "t", "y": "signal" }] }],
    });
    let figure = json!({
        "outputId": "decay-figure", "datasets": { "d": "decay" }, "config": config,
        "formats": ["svg"],
    });
    let preview = host.run("analysisFigurePreview", at(figure.clone()));
    assert!(preview["svg"].as_str().unwrap().contains("<svg"));
    // A preview too large to show as SVG comes as pixels.
    let many: String = (0..60_000).map(|i| format!("{i},{}\n", i % 977)).collect();
    let source_many = tmp.path().join("many.csv");
    std::fs::write(&source_many, format!("t,signal\n{many}")).unwrap();
    host.run(
        "analysisImport",
        at(json!({ "path": source_many, "artifactId": "many", "acceptProposals": true })),
    );
    let mut large = figure.clone();
    large["datasets"] = json!({ "d": "many" });
    let drawn = host.run("analysisFigurePreview", at(large));
    assert_eq!(drawn.get("svg"), None);
    assert!(drawn["png"].as_str().unwrap().starts_with("iVBOR"));
    host.run("analysisPublishFigure", at(figure.clone()));
    let csv = std::fs::read_to_string(root.join("results/figures/decay-figure.csv")).unwrap();
    assert!(csv.lines().count() == 7, "{csv}");
    // The plotted data is accounted for by the figure's recorded job.
    let ready = host.run("analysisValidate", at(json!({})));
    assert!(
        !ready["issues"].to_string().contains("decay-figure-data"),
        "{ready}"
    );
    document += "\\includegraphics{results/figures/decay-figure.pdf}\n\\end{document}\n";
    let mut named = figure.clone();
    named["config"]["font"] = json!({ "file": "/etc/passwd" });
    assert_eq!(
        host.fail("analysisPublishFigure", at(named)).code,
        Code::InvalidInput
    );

    let pdflatex = Command::new("pdflatex").arg("-version").output();
    if pdflatex.is_ok_and(|o| o.status.success()) {
        std::fs::write(root.join("all.tex"), document).unwrap();
        let out = Command::new("pdflatex")
            .args(["-interaction=nonstopmode", "-halt-on-error", "all.tex"])
            .current_dir(&root)
            .output()
            .unwrap();
        let log = String::from_utf8_lossy(&out.stdout);
        assert!(out.status.success(), "{log}");
    } else {
        assert!(std::env::var("LITCIUS_REQUIRE_TEX").as_deref() != Ok("1"));
    }

    // Forms can be filled again from any output of a job.
    let job =
        |id: &str| host.run("analysisRecorded", at(json!({ "artifactId": id })))["job"].clone();
    assert_eq!(job("lifetime-macros"), job("lifetime-model"));
    assert_eq!(job("lifetime-model")["kind"], "fit");
    assert_eq!(job("lifetime-model")["parameters"]["model"], "exponential");
    assert_eq!(job("summary-table")["layout"]["label"], "tab:summary");
    assert_eq!(job("decay-figure-data")["datasets"][0]["artifact"], "decay");
    assert_eq!(job("decay"), Value::Null);

    // A new version of the data: every result is made again from its record.
    std::fs::write(&source, rows.replace("5.0", "5.5")).unwrap();
    host.run(
        "analysisImport",
        at(
            json!({ "path": source, "artifactId": "decay", "newVersion": true,
                   "options": { "badRows": "exclude" } }),
        ),
    );
    assert_eq!(host.state(&w, "decay-figure"), "stale");
    let report = host.run("analysisRegenerate", at(json!({})));
    assert_eq!(report["failed"], json!([]), "{report}");
    for id in [
        "lifetime-macros",
        "groups-test",
        "groups-macros",
        "raw-table",
        "summary-table",
        "fit-table",
        "decay-figure",
        "decay-figure-data",
        "decay-figure-svg",
    ] {
        assert_eq!(host.state(&w, id), "current", "{id} {report}");
    }

    // Publishing without the SVG leaves the old one; it is not replayed.
    let mut fewer = figure;
    fewer["formats"] = json!([]);
    fewer["overwrite"] = json!(true);
    host.run("analysisPublishFigure", at(fewer));
    let refused = host.fail(
        "analysisRegenerate",
        at(json!({ "artifactId": "decay-figure-svg" })),
    );
    assert_eq!(refused.code, Code::Conflict, "{refused}");
}

fn test_content(test: &Value) -> Value {
    let mut content = test.clone();
    content["kind"] = json!("test");
    content
}
