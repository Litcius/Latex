//! The research operations against the synthetic aerodynamic workspace.
use litcius_app::research::OPERATIONS;
use litcius_app::{App, AppOptions, Token, TokenStore};
use litcius_core::{Code, CoreOptions};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

struct NoTokens;

impl TokenStore for NoTokens {
    fn load(&self) -> Result<Option<Token>, String> {
        Ok(None)
    }
    fn save(&self, _: &Token) -> Result<(), String> {
        Ok(())
    }
    fn delete(&self) -> Result<(), String> {
        Ok(())
    }
}

struct Fixture {
    tmp: tempfile::TempDir,
    app: App,
    events: Arc<Mutex<Vec<(String, Value)>>>,
}

fn copy_dir(from: &Path, to: &Path) {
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

/// A manuscript that uses nothing yet. Korean text comes before every anchor,
/// so that byte and editor offsets differ.
const EMPTY: &str = "% 양력 실험 원고 𝛼\r\n\\documentclass{article}\r\n\\begin{document}\r\n\\section{Résultats}\r\nHERE\r\n\\end{document}\r\n";

impl Fixture {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let example = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../protocol/fixtures/aerodynamics-synthetic");
        copy_dir(&example, &tmp.path().join("ws"));
        std::fs::write(tmp.path().join("ws/manuscript/main.tex"), EMPTY).unwrap();
        let mut options = AppOptions::new(CoreOptions {
            data_dir: tmp.path().join("data"),
            os_trash: false,
            ..Default::default()
        });
        options.tokens = Box::new(NoTokens);
        options.github = Some(("http://127.0.0.1:9".into(), "http://127.0.0.1:9/git".into()));
        let events: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
        let sink = events.clone();
        let app = App::new(
            options,
            Arc::new(move |name: &'static str, payload: Value| {
                sink.lock().unwrap().push((name.into(), payload));
            }),
        )
        .unwrap();
        Self { tmp, app, events }
    }

    fn path(&self, rel: &str) -> PathBuf {
        self.tmp.path().join("ws").join(rel)
    }

    fn open(&self, rel: &str) -> String {
        let root = self.tmp.path().join(rel);
        let info = self.run("projectOpen", json!({ "root": root }));
        info["id"].as_str().unwrap().into()
    }

    fn run(&self, name: &str, args: Value) -> Value {
        self.app
            .dispatch(name, args)
            .unwrap_or_else(|e| panic!("{name}: {e}"))
    }

    fn fail(&self, name: &str, args: Value) -> litcius_core::CoreError {
        self.app.dispatch(name, args).unwrap_err()
    }

    /// Inserts into `file` at `HERE`, applying the edits as the editor would.
    fn insert(&self, project: &str, file: &str, id: &str, name: Option<&str>) -> Value {
        let reply = self.run(
            "researchInsert",
            json!({ "projectId": project, "artifactId": id, "path": file, "macroName": name }),
        );
        let root = self.run("fsReadText", json!({ "projectId": project, "path": file }));
        assert_eq!(reply["preamble"]["path"], file, "{reply}");
        assert_eq!(reply["preamble"]["baseRev"], root["rev"]);
        let mut units: Vec<u16> = root["text"].as_str().unwrap().encode_utf16().collect();
        let edits = reply["preamble"]["edits"].as_array().unwrap();
        for edit in edits.iter().rev() {
            let at = |k: &str| edit[k].as_u64().unwrap() as usize;
            let insert: Vec<u16> = edit["insert"].as_str().unwrap().encode_utf16().collect();
            units.splice(at("from")..at("to"), insert);
        }
        let text = String::from_utf16(&units).unwrap().replace(
            "HERE",
            &format!("{}\r\nHERE", reply["snippet"].as_str().unwrap().trim_end()),
        );
        self.run(
            "fsWriteText",
            json!({ "projectId": project, "path": file, "text": text, "baseRev": root["rev"] }),
        );
        reply
    }

    fn insert_all(&self, project: &str, file: &str) {
        self.insert(project, file, "lift-curve-figure", None);
        self.insert(project, file, "lift-table", None);
        self.insert(project, file, "aerodynamics-values", Some("LiftCurveSlope"));
        let again = self.insert(
            project,
            file,
            "aerodynamics-macros",
            Some("\\LiftIntercept"),
        );
        assert_eq!(
            again["preamble"]["edits"],
            json!([]),
            "nothing is added twice"
        );
    }

    fn states(&self, project: &str) -> Value {
        let status = self.run("researchStatus", json!({ "projectId": project }));
        status["artifacts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| {
                (
                    a["artifactId"].as_str().unwrap().to_string(),
                    a["state"].clone(),
                )
            })
            .collect::<serde_json::Map<_, _>>()
            .into()
    }

    fn locate(&self, project: &str, mut args: Value) -> (Value, Value) {
        args["projectId"] = json!(project);
        let found = self.run("researchLocate", args);
        (found["artifactId"].clone(), found["certainty"].clone())
    }
}

fn tex() -> bool {
    let found = Command::new("latexmk")
        .arg("-version")
        .output()
        .is_ok_and(|o| o.status.success());
    if !found {
        assert!(
            std::env::var("LITCIUS_REQUIRE_TEX").as_deref() != Ok("1"),
            "LITCIUS_REQUIRE_TEX=1 but missing latexmk"
        );
        let _ = writeln!(std::io::stderr(), "SKIPPED TeX check: missing latexmk");
    }
    found
}

/// Plain latexmk on a copy of `folder` alone, without Litcius.
fn compiles_elsewhere(folder: &Path, document: &str) {
    let away = tempfile::tempdir().unwrap();
    copy_dir(folder, away.path());
    let _ = std::fs::remove_dir_all(away.path().join(".litcius"));
    let out = Command::new("latexmk")
        .args([
            "-norc",
            "-pdf",
            "-interaction=nonstopmode",
            "-halt-on-error",
        ])
        .arg(document)
        .env("openin_any", "p")
        .current_dir(away.path())
        .output()
        .unwrap();
    let log = String::from_utf8_lossy(&out.stdout);
    assert!(out.status.success(), "{log}");
    assert!(!log.contains("undefined"), "{log}");
}

#[test]
fn an_ordinary_folder_is_left_alone_until_asked() {
    let f = Fixture::new();
    std::fs::create_dir(f.tmp.path().join("plain")).unwrap();
    std::fs::write(f.tmp.path().join("plain/main.tex"), EMPTY).unwrap();
    let id = f.open("plain");
    let status = f.run("researchStatus", json!({ "projectId": id }));
    assert_eq!(status["workspace"], Value::Null);
    let register =
        json!({ "projectId": id, "artifactId": "a", "type": "figure", "path": "main.tex" });
    assert_eq!(
        f.fail("researchRegister", register.clone()).code,
        Code::NotFound
    );
    assert!(!f.tmp.path().join("plain/.litcius").exists());
    assert!(!f.tmp.path().join("plain/results").exists());

    let status = f.run("researchInit", json!({ "projectId": id, "name": "n" }));
    assert_eq!(status["workspace"]["relation"], "project");
    assert_eq!(status["workspace"]["name"], "n");
    let made = f.run("researchRegister", register.clone());
    assert_eq!(made["state"], "current");
    assert_eq!(made["generation"], Value::Null);
    assert!(made["unknown"].as_array().unwrap().contains(&json!("name")));
    assert_eq!(f.fail("researchRegister", register).code, Code::Conflict);
    for name in OPERATIONS {
        let reply = f.app.dispatch(name, json!({}));
        assert!(
            !format!("{reply:?}").contains("unknown operation"),
            "{name}"
        );
    }
}

#[test]
fn a_workspace_project_reports_inserts_and_compiles() {
    let f = Fixture::new();
    let id = f.open("ws");
    let status = f.run("researchStatus", json!({ "projectId": id }));
    assert_eq!(status["workspace"]["relation"], "project");
    assert_eq!(status["publicationPending"], false);
    assert_eq!(f.states(&id)["lift-curve-figure"], "current");

    let detail = f.run(
        "researchArtifact",
        json!({ "projectId": id, "artifactId": "aerodynamics-values" }),
    );
    assert_eq!(detail["values"][0]["name"], "LiftCurveSlope");
    assert_eq!(detail["generation"]["generator"]["name"], "fixture-script");
    assert_eq!(detail["inputs"][0]["changed"], false);
    assert!(detail["upstream"]
        .as_array()
        .unwrap()
        .iter()
        .any(|a| a["artifactId"] == "wind-tunnel-dataset" && a["direct"] == false));
    assert_eq!(detail["previousOutput"], Value::Null);
    assert_eq!(detail["manifest"]["schemaVersion"], "1.0");

    let choose = f.fail(
        "researchInsert",
        json!({ "projectId": id, "artifactId": "aerodynamics-macros", "path": "manuscript/main.tex" }),
    );
    assert_eq!(choose.detail.unwrap()["names"][0], "LiftCurveSlope");
    let raw = json!({ "projectId": id, "artifactId": "wind-tunnel-dataset", "path": "manuscript/main.tex" });
    assert_eq!(f.fail("researchInsert", raw).code, Code::InvalidInput);

    f.insert_all(&id, "manuscript/main.tex");
    let text = std::fs::read_to_string(f.path("manuscript/main.tex")).unwrap();
    assert!(text.contains("\\usepackage{graphicx}\r\n"), "{text}");
    assert!(text.contains("\\input{results/values/aerodynamics.tex}\r\n\\begin{document}"));
    assert_eq!(text.matches("\\input{results/values/").count(), 1);
    assert!(text.contains("\\label{fig:lift-curve-figure}"));
    assert!(text.contains("\\label{tab:lift-table}"));
    assert!(!f.path("linked").exists());

    if tex() {
        let built = f.run("buildRun", json!({ "projectId": id }));
        assert_eq!(built["status"], "success", "{}", built["log"]);
        f.run("buildClean", json!({ "projectId": id }));
        compiles_elsewhere(&f.path(""), "manuscript/main.tex");
    }
}

#[test]
fn a_parent_workspace_needs_permission_and_links_copies() {
    let f = Fixture::new();
    let id = f.open("ws/manuscript");
    let status = f.run("researchStatus", json!({ "projectId": id }));
    assert_eq!(status["workspace"]["access"], "required");
    assert_eq!(status["workspace"]["projectPath"], "manuscript");
    assert_eq!(status["artifacts"], json!([]));
    let detail = json!({ "projectId": id, "artifactId": "lift-table" });
    assert_eq!(
        f.fail("researchArtifact", detail.clone()).code,
        Code::NotTrusted
    );
    assert_eq!(
        f.fail("researchInit", json!({ "projectId": id })).code,
        Code::Exists
    );
    let wrong = json!({ "projectId": id, "root": f.tmp.path(), "allow": true });
    assert_eq!(f.fail("researchAllow", wrong).code, Code::InvalidInput);

    let root = status["workspace"]["root"].clone();
    let allowed = f.run(
        "researchAllow",
        json!({ "projectId": id, "root": root, "allow": true }),
    );
    assert_eq!(allowed["workspace"]["access"], "granted");
    // Project file operations still stop at the project folder.
    let outside = json!({ "projectId": id, "path": "../data/raw/wind_tunnel.csv" });
    assert_eq!(f.fail("fsReadText", outside).code, Code::InvalidPath);

    f.insert_all(&id, "main.tex");
    let text = std::fs::read_to_string(f.path("manuscript/main.tex")).unwrap();
    assert!(text
        .contains("\\includegraphics[width=\\linewidth]{linked/results/figures/lift_curve.pdf}"));
    assert!(text.contains("\\input{linked/results/values/aerodynamics.tex}"));
    assert!(!text.contains(".."));
    if tex() {
        let built = f.run("buildRun", json!({ "projectId": id }));
        assert_eq!(built["status"], "success", "{}", built["log"]);
        f.run("buildClean", json!({ "projectId": id }));
        compiles_elsewhere(&f.path("manuscript"), "main.tex");
    }

    // A changed source is reported and copied only when asked.
    let table = f.path("results/tables/lift_coefficients.tex");
    let copy = f.path("manuscript/linked/results/tables/lift_coefficients.tex");
    let newer = std::fs::read_to_string(&table)
        .unwrap()
        .replace("alpha", "beta");
    std::fs::write(&table, &newer).unwrap();
    let link = |status: &Value, path: &str| {
        status["links"]
            .as_array()
            .unwrap()
            .iter()
            .find(|l| l["path"].as_str().unwrap().ends_with(path))
            .unwrap()["state"]
            .clone()
    };
    let status = f.run("researchStatus", json!({ "projectId": id }));
    assert_eq!(link(&status, "coefficients.tex"), "outdated");
    assert_eq!(link(&status, "lift_curve.pdf"), "current");
    assert_ne!(std::fs::read_to_string(&copy).unwrap(), newer);
    let done = f.run("researchRefresh", json!({ "projectId": id }));
    assert_eq!(
        done["updated"],
        json!(["linked/results/tables/lift_coefficients.tex"])
    );
    assert_eq!(std::fs::read_to_string(&copy).unwrap(), newer);

    // A copy edited by hand is never overwritten.
    std::fs::write(&copy, "mine").unwrap();
    std::fs::write(&table, "newest").unwrap();
    let done = f.run("researchRefresh", json!({ "projectId": id }));
    assert_eq!(done["updated"], json!([]));
    assert_eq!(done["skipped"].as_array().unwrap().len(), 1);
    assert_eq!(std::fs::read_to_string(&copy).unwrap(), "mine");
    let again = json!({ "projectId": id, "artifactId": "lift-table", "path": "main.tex" });
    assert_eq!(f.fail("researchInsert", again).code, Code::Conflict);

    // Withdrawing permission hides the workspace again.
    let revoked = f.run(
        "researchAllow",
        json!({ "projectId": id, "root": root, "allow": false }),
    );
    assert_eq!(revoked["workspace"]["access"], "required");
}

#[test]
fn locating_never_guesses() {
    let f = Fixture::new();
    let id = f.open("ws");
    let none = (Value::Null, json!("none"));
    let found = |id: &str, how: &str| (json!(id), json!(how));
    let by = |reference: &str| f.locate(&id, json!({ "reference": reference }));
    assert_eq!(
        by("results/figures/lift_curve.pdf"),
        found("lift-curve-figure", "path")
    );
    assert_eq!(
        by("./results/figures/lift_curve"),
        found("lift-curve-figure", "path")
    );
    assert_eq!(by("\\LiftIntercept"), found("aerodynamics-macros", "macro"));
    assert_eq!(by("\\LiftSlope"), none);
    assert_eq!(by("lift_curve.pdf"), none);

    let text = "\\input{results/values/aerodynamics.tex}\n\\begin{document}\n\
        가 \\LiftCurveSlope{} and % \\LiftIntercept\n\
        \\begin{figure}\n\\includegraphics{results/figures/lift_curve.pdf}\n\
        \\caption{x}\\label{fig:lift-curve-figure}\n\\end{figure}\n\
        \\begin{table}\n\\caption{typed}\\label{tab:lift-table}\n\\end{table}\n\
        \\begin{figure}\n\\includegraphics{other.png}\n\\label{fig:lift-curve-figure}\n\\end{figure}\n\
        plain words\n\\end{document}\n";
    let at = |line: u32, column: u32| {
        f.locate(
            &id,
            json!({ "path": "manuscript/main.tex", "line": line, "column": column, "text": text }),
        )
    };
    assert_eq!(at(3, 4), found("aerodynamics-macros", "macro"));
    assert_eq!(at(3, 30), none, "inside a comment");
    assert_eq!(at(5, 10), found("lift-curve-figure", "path"));
    assert_eq!(at(6, 3), found("lift-curve-figure", "marker"));
    assert_eq!(at(9, 3), found("lift-table", "marker"));
    assert_eq!(at(13, 3), none, "the label is over another file");
    assert_eq!(at(15, 3), none);
    assert_eq!(at(99, 1), none);
    // Without the \input the macro is not known to be that value.
    let loose = f.locate(
        &id,
        json!({ "path": "manuscript/main.tex", "line": 1, "column": 2, "text": "\\LiftIntercept" }),
    );
    assert_eq!(loose, none);
}

#[test]
fn changes_are_announced_and_half_publications_are_not_inserted() {
    let f = Fixture::new();
    let id = f.open("ws/manuscript");
    let status = f.run("researchStatus", json!({ "projectId": id }));
    f.run(
        "researchAllow",
        json!({ "projectId": id, "root": status["workspace"]["root"], "allow": true }),
    );
    std::fs::write(f.path("results/figures/lift_curve.pdf"), "%PDF changed").unwrap();
    let start = Instant::now();
    let changed = || {
        f.events.lock().unwrap().iter().any(|(name, payload)| {
            name == "researchChanged"
                && payload["projectId"] == id.as_str()
                && payload["paths"]
                    .as_array()
                    .unwrap()
                    .contains(&json!("results/figures/lift_curve.pdf"))
        })
    };
    while !changed() {
        assert!(start.elapsed() < Duration::from_secs(10), "no event");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(f.states(&id)["lift-curve-figure"], "conflict");

    // A journal left by a publication that stopped part way.
    let journal = f.path(".litcius/journal/x.json");
    std::fs::create_dir_all(journal.parent().unwrap()).unwrap();
    std::fs::write(
        journal,
        r#"{"schemaVersion":"1.0","state":"prepared","host":"h","artifacts":["lift-table"],"entries":[]}"#,
    )
    .unwrap();
    let status = f.run("researchStatus", json!({ "projectId": id }));
    assert_eq!(status["publicationPending"], true);
    let insert = json!({ "projectId": id, "artifactId": "lift-table", "path": "main.tex" });
    assert_eq!(f.fail("researchInsert", insert).code, Code::Conflict);
    assert_eq!(
        f.fail("researchRefresh", json!({ "projectId": id })).code,
        Code::Conflict
    );
    assert!(!f.path("manuscript/linked").exists());
}

#[test]
fn dependency_and_journal_changes_are_announced_and_recovery_restores() {
    use litcius_workspace::{Manifest, Workspace};
    let f = Fixture::new();
    let project = f.open("ws");
    f.states(&project);
    let saw = |path: &str| {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let found = f.events.lock().unwrap().iter().any(|(name, p)| {
                name == "researchChanged" && p["paths"].as_array().unwrap().contains(&json!(path))
            });
            if found {
                f.events.lock().unwrap().clear();
                return;
            }
            assert!(Instant::now() < deadline, "no event for {path}");
            std::thread::sleep(Duration::from_millis(50));
        }
    };

    let edges = f.path(".litcius/dependencies.json");
    std::fs::write(
        &edges,
        "{\n  \"edges\": [],\n  \"schemaVersion\": \"1.0\"\n}\n",
    )
    .unwrap();
    saw(".litcius/dependencies.json");

    // A publisher that dies part way through, as another program would.
    let output = f.path("data/processed/wind_tunnel_linear.csv");
    let before = std::fs::read(&output).unwrap();
    for step in 1.. {
        let ws = Workspace::open(f.path("")).unwrap();
        ws.recover(false).unwrap();
        let manifest: Manifest = ws.manifest("linear-range-dataset").unwrap().unwrap().value;
        let publication = ws.begin(vec![manifest]).unwrap();
        publication
            .stage("linear-range-dataset", b"alpha_deg,cl\n")
            .unwrap();
        ws.crash_after(step);
        assert!(publication.commit().is_err(), "ran to the end at {step}");
        // Stop once the journal exists and the output was replaced.
        if ws.publication_pending().unwrap() && std::fs::read(&output).unwrap() != before {
            break;
        }
    }
    saw(".litcius/journal");
    let status = f.run("researchStatus", json!({ "projectId": project }));
    assert_eq!(status["publicationPending"], true);

    let done = f.run("researchRecover", json!({ "projectId": project }));
    assert_eq!(done["recovered"][0]["outcome"], "rolledBack", "{done}");
    assert_eq!(done["status"]["publicationPending"], false);
    assert_eq!(
        std::fs::read(f.path("data/processed/wind_tunnel_linear.csv")).unwrap(),
        before
    );
}

#[test]
fn claims_from_a_project_inside_the_workspace() {
    let f = Fixture::new();
    let id = f.open("ws/manuscript");
    let text = "% é\n\\documentclass{article}\n\\begin{document}\n\\section{Lift}\nThe slope holds.\n\\end{document}\n";
    std::fs::write(f.path("manuscript/main.tex"), text).unwrap();
    let create = json!({
        "projectId": id, "path": "main.tex", "buffers": { "main.tex": text },
        "from": text.encode_utf16().count() - "The slope holds.\n\\end{document}\n".len(),
        "to": text.encode_utf16().count() - "\n\\end{document}\n".len(),
        "evidence": [{ "artifactId": "aerodynamics-values", "valueName": "LiftCurveSlope" }],
    });
    assert_eq!(
        f.fail("researchClaimCreate", create.clone()).code,
        Code::NotTrusted
    );
    let root = f.run("researchStatus", json!({ "projectId": id }))["workspace"]["root"].clone();
    f.run(
        "researchAllow",
        json!({ "projectId": id, "root": root, "allow": true }),
    );
    let made = f.run("researchClaimCreate", create);
    assert_eq!(made["edits"][0]["projectPath"], "main.tex", "{made}");
    let all = f.run("researchClaims", json!({ "projectId": id }));
    // The editor has not saved the markers yet.
    assert_eq!(all["claims"][0]["anchor"]["status"], "unresolved", "{all}");
    let report = f.run(
        "researchImpact",
        json!({ "projectId": id, "changed": ["aerodynamics-values"] }),
    );
    assert!(!report["artifacts"].as_array().unwrap().is_empty());
}

/// What a layout edit writes: the size of a linked figure. It is manuscript layout, so the
/// artifact, its manifest and the claim over the figure stay as they were, and regenerating the
/// figure leaves the size alone.
#[test]
fn resizing_a_linked_figure_keeps_its_research_links() {
    let f = Fixture::new();
    let id = f.open("ws/manuscript");
    let root = f.run("researchStatus", json!({ "projectId": id }))["workspace"]["root"].clone();
    f.run(
        "researchAllow",
        json!({ "projectId": id, "root": root, "allow": true }),
    );
    f.insert(&id, "main.tex", "lift-curve-figure", None);
    let main = f.path("manuscript/main.tex");
    let read = || std::fs::read_to_string(&main).unwrap();
    let write = |text: &str| std::fs::write(&main, text).unwrap();
    let text = read();
    let units = |byte: usize| text[..byte].encode_utf16().count();
    let made = f.run(
        "researchClaimCreate",
        json!({
            "projectId": id, "path": "main.tex", "buffers": { "main.tex": text },
            "from": units(text.find("\\begin{figure}").unwrap()),
            "to": units(text.find("\\end{figure}").unwrap() + "\\end{figure}".len()),
            "evidence": [{ "artifactId": "lift-curve-figure" }],
        }),
    );
    let mut marked: Vec<u16> = text.encode_utf16().collect();
    for edit in made["edits"].as_array().unwrap().iter().rev() {
        let at = |k: &str| edit[k].as_u64().unwrap() as usize;
        let new: Vec<u16> = edit["text"].as_str().unwrap().encode_utf16().collect();
        marked.splice(at("from")..at("to"), new);
    }
    write(&String::from_utf16(&marked).unwrap());
    let claim = || f.run("researchClaims", json!({ "projectId": id }))["claims"][0].clone();
    let before = claim();
    assert_eq!(before["anchor"]["status"], "resolved", "{before}");
    let manifests = || {
        let mut all: Vec<(PathBuf, Vec<u8>)> = std::fs::read_dir(f.path("results/manifests"))
            .unwrap()
            .map(|e| e.unwrap().path())
            .map(|p| (p.clone(), std::fs::read(p).unwrap()))
            .collect();
        all.sort();
        all
    };
    let recorded = manifests();

    let resized = read().replace("width=\\linewidth", "width=0.6\\linewidth");
    write(&resized);
    let after = claim();
    assert_eq!(after["state"], before["state"], "{after}");
    assert_eq!(after["anchor"]["status"], "resolved");
    assert_eq!(f.states(&id)["lift-curve-figure"], "current");
    assert_eq!(manifests(), recorded);
    let line = resized
        .lines()
        .position(|l| l.contains("includegraphics"))
        .unwrap();
    let at = json!({ "path": "main.tex", "line": line + 1, "column": 3 });
    assert_eq!(f.locate(&id, at).0, "lift-curve-figure");

    let figure = f.path("results/figures/lift_curve.pdf");
    let mut newer = std::fs::read(&figure).unwrap();
    newer.extend_from_slice(b"% regenerated\n");
    std::fs::write(&figure, &newer).unwrap();
    let done = f.run("researchRefresh", json!({ "projectId": id }));
    assert_eq!(
        done["updated"],
        json!(["linked/results/figures/lift_curve.pdf"])
    );
    assert_eq!(read(), resized);
}
