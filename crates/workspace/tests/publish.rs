//! Generations, states and fault injection.
mod common;
use common::*;
use litcius_workspace::*;
use std::path::Path;

fn outputs(version: &str) -> Vec<(Manifest, String)> {
    vec![
        (
            manifest("model", "statisticalModel", "results/model.json", &["data"]),
            format!("model {version}"),
        ),
        (
            manifest("table", "table", "results/tables/t.tex", &["model"]),
            format!("table {version}"),
        ),
        (
            manifest("figure", "figure", "results/figures/f.pdf", &["model"]),
            format!("figure {version}"),
        ),
    ]
}

fn publish(ws: &Workspace, version: &str) -> Result<String> {
    let owned = outputs(version);
    let borrowed: Vec<(Manifest, &str)> =
        owned.iter().map(|(m, t)| (m.clone(), t.as_str())).collect();
    run(ws, &borrowed)
}

/// The visible files and manifests.
fn snapshot(root: &Path) -> Vec<Option<String>> {
    outputs("")
        .iter()
        .flat_map(|(m, _)| {
            [
                get(root, &m.path),
                get(root, &format!("results/manifests/{}.json", m.artifact_id)),
            ]
        })
        .collect()
}

fn texts(root: &Path) -> Vec<Option<String>> {
    outputs("")
        .iter()
        .map(|(m, _)| get(root, &m.path))
        .collect()
}

fn leftovers(root: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with(".litcius-tmp-") {
                out.push(name);
            } else if path.is_dir() {
                if path.ends_with(".litcius/staging") || path.ends_with(".litcius/journal") {
                    out.extend(
                        std::fs::read_dir(&path)
                            .unwrap()
                            .map(|e| e.unwrap().path().display().to_string()),
                    );
                }
                stack.push(path);
            }
        }
    }
    out
}

/// Kills publication at every step, then recovery at every step, and checks that
/// the result is one complete generation.
fn crash_everywhere(first: bool) {
    let mut rolled_back = 0;
    let mut completed = 0;
    for step in 0.. {
        let mut finished = false;
        for recovery_step in 0.. {
            let (tmp, ws) = small();
            if !first {
                publish(&ws, "one").unwrap();
            }
            let old = snapshot(tmp.path());
            ws.crash_after(step);
            let result = publish(&ws, "two");
            if result.is_ok() {
                finished = true;
                break;
            }
            drop(ws);

            let ws = Workspace::open(tmp.path()).unwrap();
            let pending = ws.publication_pending().unwrap();
            if !pending {
                assert!(snapshot(tmp.path()) == old, "step {step}: torn, no journal");
            }
            ws.crash_after(recovery_step);
            let interrupted = ws.recover(false).is_err();
            let ws = Workspace::open(tmp.path()).unwrap();
            let done = ws.recover(false).unwrap();
            assert!(!ws.publication_pending().unwrap());

            let now = texts(tmp.path());
            let new: Vec<_> = outputs("two").into_iter().map(|o| Some(o.1)).collect();
            if now == new {
                completed += 1;
                assert_eq!(state(&ws, "figure"), State::Current, "step {step}");
            } else {
                rolled_back += usize::from(!done.is_empty());
                assert!(snapshot(tmp.path()) == old, "step {step}: mixed {now:?}");
            }
            let left = leftovers(tmp.path());
            assert!(left.is_empty(), "step {step}/{recovery_step}: {left:?}");
            // And the workspace still works.
            publish(&ws, "three").unwrap();
            assert_eq!(state(&ws, "table"), State::Current);
            if !interrupted {
                break;
            }
        }
        if finished {
            assert!(step > 8, "only {step} steps");
            break;
        }
    }
    assert!(
        rolled_back > 0 && completed > 0,
        "{rolled_back} {completed}"
    );
}

#[test]
fn a_crash_at_any_step_of_a_first_publication_leaves_all_or_nothing() {
    crash_everywhere(true);
}

#[test]
fn a_crash_at_any_step_of_a_replacement_leaves_old_or_new() {
    crash_everywhere(false);
}

#[test]
fn an_error_after_the_commit_record_never_leaves_it_saying_committed() {
    let mut interrupted = 0;
    // Fail the rollback at each of its steps (the earlier steps are the publication).
    for step in 15..23 {
        let (tmp, ws) = small();
        publish(&ws, "one").unwrap();
        let old = snapshot(tmp.path());
        ws.fail_after_commit_record();
        ws.crash_after(step);
        assert!(publish(&ws, "two").is_err());
        let ws = Workspace::open(tmp.path()).unwrap();
        if ws.publication_pending().unwrap() {
            interrupted += 1;
            let journal = std::fs::read_dir(tmp.path().join(".litcius/journal"))
                .unwrap()
                .next()
                .unwrap()
                .unwrap();
            let text = std::fs::read_to_string(journal.path()).unwrap();
            assert!(text.contains("prepared"), "step {step}: {text}");
            let done = ws.recover(false).unwrap();
            assert!(matches!(done[0], Recovery::RolledBack(_)), "{done:?}");
        }
        assert!(snapshot(tmp.path()) == old, "step {step}: mixed");
    }
    assert!(interrupted > 3, "{interrupted}");
}

#[test]
fn half_published_state_is_visible_and_not_overwritten_by_recovery() {
    let (tmp, ws) = small();
    publish(&ws, "one").unwrap();
    ws.crash_after(9); // after some outputs have been replaced
    assert!(publish(&ws, "two").is_err());
    let ws = Workspace::open(tmp.path()).unwrap();
    assert!(ws.publication_pending().unwrap());
    let report = ws.status().unwrap();
    assert!(report
        .problems
        .iter()
        .any(|p| p.message.contains("interrupted")));
    assert_eq!(report.artifacts["figure"].state, State::Conflict);

    // Someone edits a half-published file before recovery runs.
    put(tmp.path(), "results/model.json", "hand edit");
    let done = ws.recover(false).unwrap();
    assert!(matches!(done[0], Recovery::Blocked(..)), "{done:?}");
    assert_eq!(get(tmp.path(), "results/model.json").unwrap(), "hand edit");
    assert!(publish(&ws, "three").is_err());
}

#[test]
fn success_keeps_the_previous_generation_and_failure_destroys_nothing() {
    let (tmp, ws) = small();
    publish(&ws, "one").unwrap();
    publish(&ws, "two").unwrap();
    publish(&ws, "three").unwrap();
    let (saved, hash) = ws.previous_output("figure").unwrap().unwrap();
    assert_eq!(std::fs::read_to_string(saved).unwrap(), "figure two");
    assert_eq!(hash, hash_bytes(b"figure two"));
    let history = std::fs::read_dir(tmp.path().join(".litcius/history")).unwrap();
    assert_eq!(history.count(), 1, "older generations are pruned");

    put(tmp.path(), "data.csv", "x,y\n9,9\n");
    assert_eq!(state(&ws, "model"), State::Stale);
    let run = ws.begin(vec![outputs("x")[0].0.clone()]).unwrap();
    assert_eq!(state(&ws, "model"), State::Processing);
    let second = ws.begin(vec![outputs("x")[0].0.clone()]).map(drop);
    assert_eq!(second.unwrap_err().code, Code::Busy);
    run.fail("regression did not converge").unwrap();
    assert_eq!(state(&ws, "model"), State::Failed);
    assert_eq!(state(&ws, "figure"), State::Stale);
    assert_eq!(
        get(tmp.path(), "results/model.json").unwrap(),
        "model three"
    );

    // Missing staged output: nothing changes.
    let run = ws.begin(vec![outputs("x")[0].0.clone()]).unwrap();
    assert!(run.commit().is_err());
    assert_eq!(
        get(tmp.path(), "results/model.json").unwrap(),
        "model three"
    );

    // A later input change supersedes the failure.
    put(tmp.path(), "data.csv", "x,y\n8,8\n");
    assert_eq!(state(&ws, "model"), State::Stale);
    publish(&ws, "four").unwrap();
    assert_eq!(state(&ws, "model"), State::Current);
}

#[test]
fn races_and_hand_edits_are_conflicts() {
    let (tmp, ws) = small();
    publish(&ws, "one").unwrap();
    let model = || outputs("two")[0].0.clone();

    // The input changes while the run is computing.
    let run_ = ws.begin(vec![model()]).unwrap();
    run_.stage("model", b"new").unwrap();
    put(tmp.path(), "data.csv", "changed");
    assert_eq!(run_.commit().unwrap_err().code, Code::Conflict);

    // Someone else updates the manifest.
    let run_ = ws.begin(vec![model()]).unwrap();
    run_.stage("model", b"new").unwrap();
    let mut other = ws.manifest("model").unwrap().unwrap();
    other.value.name = Some("renamed".into());
    ws.save_manifest(&other.value, Some(&other.revision))
        .unwrap();
    assert_eq!(run_.commit().unwrap_err().code, Code::Conflict);
    assert_eq!(
        ws.save_manifest(&other.value, Some(&other.revision))
            .unwrap_err()
            .code,
        Code::Conflict
    );
    assert_eq!(
        ws.save_manifest(&other.value, None).unwrap_err().code,
        Code::Conflict
    );

    // A generated file edited by hand is not silently replaced.
    put(tmp.path(), "results/model.json", "hand edit");
    assert_eq!(state(&ws, "model"), State::Conflict);
    let mut run_ = ws.begin(vec![model()]).unwrap();
    run_.stage("model", b"new").unwrap();
    assert_eq!(run_.commit().unwrap_err().code, Code::Conflict);
    assert_eq!(get(tmp.path(), "results/model.json").unwrap(), "hand edit");
    run_ = ws.begin(vec![model()]).unwrap();
    run_.allow_overwrite();
    run_.stage("model", b"new").unwrap();
    run_.commit().unwrap();

    // A generation may not close a cycle.
    put(tmp.path(), "later.csv", "d");
    ws.register(manifest("later", "table", "later.csv", &["model"]))
        .unwrap();
    let mut looped = model();
    looped.dependencies.push("later".into());
    let run_ = ws.begin(vec![looped]).unwrap();
    run_.stage("model", b"newer").unwrap();
    assert!(run_.commit().unwrap_err().message.contains("cycle"));

    // Raw data is never replaced; outputs cannot take another artifact's file.
    for bad in [
        manifest("data", "rawDataset", "data.csv", &[]),
        manifest("thief", "figure", "DATA.csv", &[]),
        manifest("thief", "figure", "results/manifests/data.json", &[]),
    ] {
        let id = bad.artifact_id.clone();
        let mut run_ = ws.begin(vec![bad]).unwrap();
        run_.allow_overwrite();
        run_.stage(&id, b"new").unwrap();
        assert!(run_.commit().is_err(), "{id}");
    }
    assert_eq!(get(tmp.path(), "data.csv").unwrap(), "changed");
}

#[test]
fn values_and_macros_are_published_together_without_collisions() {
    let (tmp, ws) = small();
    let publish_set = |stem: &str, name: &str| {
        let set = ValueSet::new(vec![NumericValue::new(name, "1.5")]);
        let json = String::from_utf8(set.to_json().unwrap()).unwrap();
        let tex_path = format!("results/values/{stem}.tex");
        let tex = set.to_latex(&tex_path).unwrap();
        run(
            &ws,
            &[
                (
                    manifest(
                        &format!("{stem}-values"),
                        "numericalResult",
                        &format!("results/values/{stem}.values.json"),
                        &["data"],
                    ),
                    &json,
                ),
                (
                    manifest(
                        &format!("{stem}-macros"),
                        "numericalResult",
                        &tex_path,
                        &[&format!("{stem}-values")],
                    ),
                    &tex,
                ),
            ],
        )
    };
    publish_set("a", "Slope").unwrap();
    assert_eq!(state(&ws, "a-macros"), State::Current);
    assert_eq!(publish_set("b", "Slope").unwrap_err().code, Code::Conflict);
    assert!(get(tmp.path(), "results/values/b.tex").is_none());
    publish_set("b", "Offset").unwrap();

    // Only half of a generation arrives, as through a sync client.
    let old = get(tmp.path(), "results/manifests/a-macros.json").unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    publish_set("a", "Slope").unwrap();
    put(tmp.path(), "results/manifests/a-macros.json", &old);
    assert_eq!(state(&ws, "a-values"), State::Conflict);
}
