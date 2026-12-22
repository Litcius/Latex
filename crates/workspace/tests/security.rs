//! Untrusted workspaces, path attacks, file-system edge cases.
mod common;
use common::*;
use litcius_workspace::*;

#[test]
fn hostile_paths_are_refused() {
    for bad in [
        "",
        "..",
        "../a",
        "a/../../b",
        "/etc/passwd",
        "a\\b",
        "C:/x",
        "//host/share",
        "a//b",
        "./a",
        "CON",
        "x/aux.txt",
        "COM¹",
        "a.",
        "a ",
        "a\0b",
        "a:stream",
    ] {
        assert!(check_relative(bad).is_err(), "{bad:?}");
    }
    assert!(check_relative("데이터/결과 1.csv").is_ok());
}

#[test]
fn a_folder_opens_without_creating_anything() {
    let tmp = tempfile::tempdir().unwrap();
    put(tmp.path(), "main.tex", "x");
    let ws = Workspace::open(tmp.path()).unwrap();
    assert!(!ws.is_initialized());
    assert!(ws.status().unwrap().artifacts.is_empty());
    assert!(!ws.publication_pending().unwrap());
    assert!(ws
        .save_manifest(&Manifest::new("a", "figure", "a.pdf"), None)
        .is_err());
    assert!(ws.recover(false).is_err());
    assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 1);
}

#[cfg(unix)]
#[test]
fn links_never_lead_out_or_into_private_folders() {
    use std::os::unix::fs::symlink;
    let (tmp, ws) = small();
    let outside = tempfile::tempdir().unwrap();
    put(outside.path(), "secret", "s");
    symlink(outside.path(), tmp.path().join("out")).unwrap();
    symlink(tmp.path().join(".litcius"), tmp.path().join("dot")).unwrap();
    symlink(outside.path().join("none"), tmp.path().join("dangling")).unwrap();
    symlink(tmp.path().join("data.csv"), tmp.path().join("alias")).unwrap();
    for bad in ["out/secret", "dot/workspace.json", "dangling"] {
        assert!(ws.resolve(bad).is_err(), "{bad}");
        let m = manifest("x", "figure", bad, &[]);
        assert!(ws.register(m).is_err(), "{bad}");
    }
    // Writing through a link is refused even inside the workspace.
    let mut run_ = ws
        .begin(vec![manifest("x", "figure", "alias", &[])])
        .unwrap();
    run_.allow_overwrite();
    run_.stage("x", b"new").unwrap();
    assert!(run_.commit().is_err());
    assert_eq!(get(tmp.path(), "data.csv").unwrap(), "x,y\n1,2\n");

    // A linked .litcius folder is not written through.
    let other = tempfile::tempdir().unwrap();
    symlink(outside.path(), other.path().join(".litcius")).unwrap();
    assert!(Workspace::init(other.path(), WorkspaceConfig::default()).is_err());
    assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 1);
}

#[test]
fn a_forged_journal_cannot_write_private_files() {
    let (tmp, ws) = small();
    put(tmp.path(), ".git/hooks/pre-commit", "mine");
    put(tmp.path(), ".litcius/staging/evil/old/0", "#!/bin/sh\n");
    let journal = serde_json::json!({
        "schemaVersion": "1.0", "state": "prepared", "host": "x", "artifacts": [],
        "entries": [{"path": ".git/hooks/pre-commit",
                     "newHash": hash_bytes(b"mine"),
                     "oldHash": hash_bytes(b"#!/bin/sh\n")}],
    });
    put(
        tmp.path(),
        ".litcius/journal/evil.json",
        &journal.to_string(),
    );
    assert!(matches!(
        ws.recover(false).unwrap()[0],
        Recovery::Blocked(..)
    ));
    assert!(matches!(
        ws.recover(true).unwrap()[0],
        Recovery::Blocked(..)
    ));
    assert_eq!(get(tmp.path(), ".git/hooks/pre-commit").unwrap(), "mine");
}

#[test]
fn oversized_and_deeply_nested_metadata_becomes_a_problem() {
    let (tmp, ws) = small();
    put(
        tmp.path(),
        "results/manifests/big.json",
        &" ".repeat(2 << 20),
    );
    put(
        tmp.path(),
        "results/manifests/deep.json",
        &"[".repeat(500_000),
    );
    put(
        tmp.path(),
        "results/manifests/merge.json",
        "<<<<<<< HEAD\n{}\n",
    );
    let copy = get(tmp.path(), "results/manifests/data.json").unwrap();
    put(
        tmp.path(),
        "results/manifests/data (conflicted copy).json",
        &copy,
    );
    let report = ws.status().unwrap();
    assert_eq!(report.problems.len(), 4, "{:?}", report.problems);
    assert_eq!(report.artifacts["data"].state, State::Conflict);
}

#[test]
fn newer_major_versions_are_read_only_and_unknown_fields_survive() {
    let (tmp, ws) = small();
    let mut found = ws.manifest("data").unwrap().unwrap();
    found
        .value
        .extra
        .insert("vendor".into(), serde_json::json!({"keep": [1, 2.5]}));
    let revision = ws
        .save_manifest(&found.value, Some(&found.revision))
        .unwrap();
    let mut again = ws.manifest("data").unwrap().unwrap();
    again.value.name = Some("n".into());
    ws.save_manifest(&again.value, Some(&revision)).unwrap();
    let again = ws.manifest("data").unwrap().unwrap();
    assert_eq!(again.value.extra["vendor"]["keep"][1], 2.5);

    let text = get(tmp.path(), "results/manifests/data.json").unwrap();
    let newer = text.replace("\"schemaVersion\": \"1.0\"", "\"schemaVersion\": \"2.0\"");
    put(tmp.path(), "results/manifests/data.json", &newer);
    let found = ws.manifest("data").unwrap().unwrap();
    assert_eq!(
        ws.save_manifest(&found.value, Some(&found.revision))
            .unwrap_err()
            .code,
        Code::Unsupported
    );
    // Even a caller that rewrites the version cannot overwrite it.
    let mut downgraded = found.value.clone();
    downgraded.schema_version = "1.0".into();
    assert_eq!(
        ws.save_manifest(&downgraded, Some(&found.revision))
            .unwrap_err()
            .code,
        Code::Unsupported
    );

    put(
        tmp.path(),
        ".litcius/workspace.json",
        "{\"schemaVersion\":\"2.0\"}",
    );
    let ws = Workspace::open(tmp.path()).unwrap();
    assert!(ws.is_read_only());
    assert_eq!(ws.create_layout().unwrap_err().code, Code::Unsupported);
}

#[test]
fn a_same_size_edit_is_detected_at_once() {
    let (tmp, ws) = small();
    run(
        &ws,
        &[(manifest("out", "table", "out.tex", &["data"]), "o")],
    )
    .unwrap();
    let path = tmp.path().join("data.csv");
    let set_age = |seconds| {
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(seconds))
            .unwrap();
    };
    // Twice in a row, within one time-stamp tick.
    assert_eq!(state(&ws, "out"), State::Current);
    put(tmp.path(), "data.csv", "x,y\n1,3\n");
    assert_eq!(state(&ws, "out"), State::Stale);
    put(tmp.path(), "data.csv", "x,y\n1,2\n");
    assert_eq!(state(&ws, "out"), State::Current);

    // An old, cached file edited while keeping its size and modification time.
    set_age(100);
    let time = std::fs::metadata(&path).unwrap().modified().unwrap();
    assert_eq!(state(&ws, "out"), State::Current);
    if cfg!(unix) {
        std::thread::sleep(std::time::Duration::from_millis(20));
        put(tmp.path(), "data.csv", "x,y\n1,7\n");
        let file = std::fs::File::options().write(true).open(&path).unwrap();
        file.set_modified(time).unwrap();
        drop(file);
        assert_eq!(state(&ws, "out"), State::Stale);
    }
}

#[test]
fn unicode_forms_match_and_case_collisions_are_refused() {
    let (tmp, ws) = small();
    let nfc = "\u{d55c}.csv";
    let nfd = "\u{1112}\u{1161}\u{11ab}.csv";
    assert_eq!(fold(nfc), fold(nfd));
    // Created decomposed (as some macOS tools do), referenced composed.
    put(tmp.path(), nfd, "h");
    ws.register(manifest("hangul", "rawDataset", nfc, &[]))
        .unwrap();
    assert_eq!(state(&ws, "hangul"), State::Current);
    // A second spelling on a case- and form-sensitive file system.
    if cfg!(target_os = "linux") {
        put(tmp.path(), nfc, "other");
        assert!(ws.resolve(nfc).is_err());
        put(tmp.path(), "Data.CSV", "other");
        assert!(ws.resolve("data.csv").is_err());
        assert_eq!(state(&ws, "data"), State::Conflict);
    }
}

#[test]
fn latex_paths_are_relative_to_the_compile_folder() {
    assert_eq!(
        latex_path("", "results/values/a.tex"),
        "results/values/a.tex"
    );
    assert_eq!(latex_path("manuscript", "manuscript/a.tex"), "a.tex");
    assert_eq!(
        latex_path("manuscript", "results/values/a.tex"),
        "../results/values/a.tex"
    );
}
