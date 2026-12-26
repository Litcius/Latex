mod common;
use common::*;
use litcius_core::{Code, CoreEvent};
use serde_json::json;

#[test]
fn path_escapes_are_rejected_through_dispatch() {
    let e = env();
    let p = e.project("p", &[("main.tex", "x")]);
    std::fs::write(e.root.join("secret.txt"), "secret").unwrap();
    link_dir(&e.root, &e.root.join("p/out"));
    for path in [
        "../secret.txt",
        "/etc/passwd",
        "a\\..\\..\\b",
        "C:/Windows/x",
        "out/secret.txt",
        "nul.tex",
    ] {
        for op in [
            "fsReadText",
            "fsReadBinary",
            "fsDelete",
            "fsCreateDir",
            "fsDuplicate",
            "fsExtractZip",
        ] {
            let err = e
                .call(op, json!({ "projectId": p.id, "path": path, "dir": "" }))
                .unwrap_err();
            assert_eq!(err.code, Code::InvalidPath, "{op} {path}");
        }
        let write = json!({ "projectId": p.id, "path": path, "text": "x", "baseRev": null });
        assert_eq!(
            e.call("fsWriteText", write).unwrap_err().code,
            Code::InvalidPath
        );
        let rename = json!({ "projectId": p.id, "from": "main.tex", "to": path });
        assert_eq!(
            e.call("fsRename", rename).unwrap_err().code,
            Code::InvalidPath
        );
    }
    assert_eq!(
        std::fs::read_to_string(e.root.join("secret.txt")).unwrap(),
        "secret"
    );
    assert_eq!(e.call("nope", json!({})).unwrap_err().code, Code::NotFound);
    assert_eq!(
        e.call("fsTree", json!({})).unwrap_err().code,
        Code::InvalidInput
    );
    let tree = e.call("fsTree", args(&p.id)).unwrap();
    assert!(
        !tree.to_string().contains("\"out\""),
        "escaping link listed: {tree}"
    );
}

#[test]
fn writes_detect_conflicts_and_preserve_bytes() {
    let e = env();
    let p = e.project("p", &[]);
    let file = e.root.join("p/a.tex");
    std::fs::write(&file, b"\xEF\xBB\xBFone\r\ntwo\r\n").unwrap();
    std::fs::write(e.root.join("p/l.tex"), b"caf\xE9\r\n").unwrap();

    let read = e
        .call("fsReadText", json!({ "projectId": p.id, "path": "a.tex" }))
        .unwrap();
    assert_eq!(
        (read["encoding"].as_str(), read["text"].as_str()),
        (Some("utf-8-bom"), Some("one\r\ntwo\r\n"))
    );
    let write = |text: &str, rev: serde_json::Value| {
        e.call(
            "fsWriteText",
            json!({ "projectId": p.id, "path": "a.tex", "text": text, "baseRev": rev }),
        )
    };
    let rev = write("one\r\nthree\r\n", read["rev"].clone()).unwrap()["rev"].clone();
    assert_eq!(
        std::fs::read(&file).unwrap(),
        b"\xEF\xBB\xBFone\r\nthree\r\n"
    );

    std::fs::write(&file, "external change").unwrap();
    let err = write("mine", rev).unwrap_err();
    assert_eq!(err.code, Code::Conflict);
    assert!(err.detail.unwrap()["diskRev"].is_string());
    assert_eq!(write("mine", json!(null)).unwrap_err().code, Code::Conflict);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "external change");

    let latin = e.core.fs_read_text(&p.id, "l.tex").unwrap();
    e.core
        .fs_write_text(&p.id, "l.tex", &latin.text, Some(&latin.rev), None)
        .unwrap();
    assert_eq!(
        std::fs::read(e.root.join("p/l.tex")).unwrap(),
        b"caf\xE9\r\n"
    );
}

#[test]
fn file_operations() {
    let e = env();
    let p = e.project("p", &[("a/b.tex", "b")]);
    let id = p.id.as_str();
    assert_eq!(e.core.fs_duplicate(id, "a/b.tex").unwrap(), "a/b-copy.tex");
    assert_eq!(
        e.core.fs_duplicate(id, "a/b.tex").unwrap(),
        "a/b-copy-2.tex"
    );
    assert_eq!(
        e.core
            .fs_rename(id, "a/b.tex", "a/b-copy.tex")
            .unwrap_err()
            .code,
        Code::Exists
    );
    e.core.fs_rename(id, "a/b.tex", "c/d.tex").unwrap();
    assert_eq!(
        e.core.fs_rename(id, "c", "c/inner").unwrap_err().code,
        Code::InvalidInput
    );
    e.core.fs_delete(id, "c/d.tex").unwrap();
    assert!(!e.root.join("p/c/d.tex").exists());
    let trashed: Vec<_> = std::fs::read_dir(e.root.join("p/.litcius/trash"))
        .unwrap()
        .collect();
    assert_eq!(trashed.len(), 1);
    let png = json!({ "projectId": id, "path": "i.png", "base64": "AAEC", "overwrite": false });
    e.call("fsWriteBinary", png.clone()).unwrap();
    assert_eq!(e.call("fsWriteBinary", png).unwrap_err().code, Code::Exists);
    assert_eq!(
        e.core.fs_read_text(id, "i.png").unwrap_err().code,
        Code::InvalidInput
    );
    assert_eq!(e.core.fs_read_binary(id, "i.png").unwrap().base64, "AAEC");
}

#[test]
fn search_modes() {
    let e = env();
    let p = e.project("p", &[("a.tex", "Cat catalog cat\n한 \\cat{x}\n")]);
    std::fs::write(e.root.join("p/bin.dat"), b"cat\0cat").unwrap();
    let find = |q: &str, regex: bool, case: bool, word: bool| {
        e.core
            .search_project(&p.id, q, regex, case, word)
            .unwrap()
            .hits
    };
    assert_eq!(find("cat", false, false, false).len(), 4);
    assert_eq!(find("cat", false, true, false).len(), 3);
    assert_eq!(find("cat", false, false, true).len(), 3);
    assert_eq!(find("c.t[a-z]+", true, true, false).len(), 1);
    let hit = &find("\\cat", false, true, true)[0];
    assert_eq!((hit.line, hit.column, hit.length), (2, 3, 4));
    assert!(e
        .core
        .search_project(&p.id, "(", true, false, false)
        .is_err());
    std::fs::write(e.root.join("p/many.txt"), "z\n".repeat(3000)).unwrap();
    let many = e
        .core
        .search_project(&p.id, "z", false, false, false)
        .unwrap();
    assert!(many.truncated && many.hits.len() == 2000);
}

#[test]
fn zip_import_is_safe() {
    let e = env();
    let parent = e.path("");
    let import =
        |zip_name: &str, name: &str| e.core.project_import_zip(&e.path(zip_name), &parent, name);

    zip(
        &e.root.join("slip.zip"),
        &[("ok.tex", b"1"), ("a/../../evil", b"x")],
        &[],
    );
    assert_eq!(
        import("slip.zip", "slip").unwrap_err().code,
        Code::InvalidPath
    );
    assert!(!e.root.join("slip").exists() && !e.root.join("evil").exists());
    zip(&e.root.join("abs.zip"), &[("/etc/evil", b"x")], &[]);
    assert_eq!(
        import("abs.zip", "abs").unwrap_err().code,
        Code::InvalidPath
    );
    zip(&e.root.join("win.zip"), &[("..\\evil", b"x")], &[]);
    assert_eq!(
        import("win.zip", "win").unwrap_err().code,
        Code::InvalidPath
    );

    zip(
        &e.root.join("wrap.zip"),
        &[
            ("top/main.tex", b"\\documentclass{a}"),
            ("__MACOSX/top/._main.tex", b"x"),
            ("top/.git/config", b"x"),
        ],
        &[("top/link", "/etc/passwd")],
    );
    let info = import("wrap.zip", "w").unwrap();
    assert_eq!(info.root_candidates, ["main.tex"]);
    assert!(e.root.join("w/main.tex").is_file());
    for gone in ["w/link", "w/top", "w/__MACOSX", "w/.git"] {
        assert!(e.root.join(gone).symlink_metadata().is_err(), "{gone}");
    }
    assert_eq!(import("wrap.zip", "w").unwrap_err().code, Code::Exists);

    let limits = litcius_core::zipio::ZipLimits {
        max_entries: 3,
        max_file_bytes: 1000,
        max_total_bytes: 1500,
    };
    let big = vec![0u8; 900];
    zip(&e.root.join("bomb.zip"), &[("a", &big), ("b", &big)], &[]);
    let dest = e.root.join("bomb");
    let err = litcius_core::zipio::import(&e.root.join("bomb.zip"), &dest, limits).unwrap_err();
    assert_eq!(err.code, Code::InvalidInput);
    assert!(!dest.exists(), "partial import left behind");
    zip(
        &e.root.join("many.zip"),
        &[("a", b""), ("b", b""), ("c", b""), ("d", b"")],
        &[],
    );
    assert!(litcius_core::zipio::import(&e.root.join("many.zip"), &dest, limits).is_err());
}

#[test]
fn export_omits_private_and_output_files() {
    let e = env();
    let p = e.project(
        "p",
        &[
            ("main.tex", "x"),
            (".git/config", "g"),
            (".litcius/build/main.pdf", "p"),
            ("s/a.tex", "a"),
        ],
    );
    let count = e
        .call(
            "projectExportZip",
            json!({ "projectId": p.id, "dest": e.path("out.zip") }),
        )
        .unwrap();
    assert_eq!(count["fileCount"], 2);
}

#[test]
fn trust_is_outside_the_project_and_not_inherited() {
    let e = env();
    let p = e.core.project_create(&e.path(""), "p", "blank").unwrap();
    assert!(!p.trusted);
    e.trust(&p.id);
    assert!(e.core.project_open(&p.root).unwrap().trusted);
    e.core.project_close(&p.id);
    std::fs::remove_dir_all(&p.root).unwrap();
    assert!(
        !e.core
            .project_create(&e.path(""), "p", "blank")
            .unwrap()
            .trusted
    );
    assert_eq!(e.call("projectRecent", json!({})).unwrap()[0]["name"], "p");
}

#[test]
fn recovery_survives_a_restart() {
    let e = env();
    let p = e.project("p", &[("a.tex", "saved")]);
    let rev = e.core.fs_read_text(&p.id, "a.tex").unwrap().rev;
    e.call(
        "recoverySave",
        json!({ "projectId": p.id, "path": "a.tex", "text": "unsaved", "baseRev": rev }),
    )
    .unwrap();
    // A new core over the same data directory stands for a restarted application.
    let options = litcius_core::CoreOptions {
        data_dir: e.root.join("data"),
        os_trash: false,
        ..Default::default()
    };
    let again = litcius_core::Core::new(options, std::sync::Arc::new(|_| {}));
    let p = again.project_open(&p.root).unwrap();
    let list = again.recovery_list(&p.id).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].text, "unsaved");
    assert_eq!(list[0].disk_rev.as_deref(), Some(rev.as_str()));
    again.recovery_discard(&p.id, "a.tex").unwrap();
    again.recovery_discard(&p.id, "a.tex").unwrap();
    assert!(again.recovery_list(&p.id).unwrap().is_empty());
}

#[test]
fn snapshots_restore_and_keep_the_previous_state() {
    let e = env();
    let p = e.project(
        "p",
        &[("main.tex", "v1"), ("c/a.tex", "a"), (".git/HEAD", "ref")],
    );
    let id = p.id.as_str();
    let first = e.core.snapshot_create(id, Some("one".into())).unwrap();
    assert_eq!(first.file_count, 2);
    std::fs::write(e.root.join("p/main.tex"), "v2").unwrap();
    std::fs::write(e.root.join("p/new.tex"), "new").unwrap();
    std::fs::remove_file(e.root.join("p/c/a.tex")).unwrap();
    assert_eq!(
        e.core.snapshot_files(id, &first.id).unwrap(),
        ["c/a.tex", "main.tex"]
    );
    assert_eq!(
        e.core
            .snapshot_read_file(id, &first.id, "main.tex")
            .unwrap(),
        "v1"
    );
    assert!(e.core.snapshot_read_file(id, "../x", "main.tex").is_err());

    e.core.snapshot_restore(id, &first.id).unwrap();
    assert_eq!(
        std::fs::read_to_string(e.root.join("p/main.tex")).unwrap(),
        "v1"
    );
    assert_eq!(
        std::fs::read_to_string(e.root.join("p/c/a.tex")).unwrap(),
        "a"
    );
    assert!(!e.root.join("p/new.tex").exists() && e.root.join("p/.git/HEAD").exists());

    let list = e.call("snapshotList", args(id)).unwrap();
    assert_eq!(list[0]["reason"], "beforeRestore");
    let before = list[0]["id"].as_str().unwrap();
    assert_eq!(
        e.core.snapshot_read_file(id, before, "new.tex").unwrap(),
        "new"
    );
    assert_eq!(
        e.core.snapshot_read_file(id, before, "main.tex").unwrap(),
        "v2"
    );
}

#[test]
fn watcher_reports_changes_but_not_build_output() {
    let e = env();
    let p = e.project("p", &[("main.tex", "x"), (".litcius/build/k", "")]);
    std::fs::write(e.root.join("p/.litcius/build/main.log"), "noise").unwrap();
    std::fs::write(e.root.join("p/other.tex"), "y").unwrap();
    // Events of the files the project was set up with may still arrive first.
    let mut paths = Vec::new();
    for _ in 0..200 {
        std::thread::sleep(std::time::Duration::from_millis(25));
        paths.clear();
        for event in e.events.lock().unwrap().iter() {
            if let CoreEvent::FsChanged {
                project_id,
                paths: changed,
            } = event
            {
                assert_eq!(project_id, &p.id);
                paths.extend(changed.clone());
            }
        }
        if paths.iter().any(|p| p == "other.tex") {
            break;
        }
    }
    assert!(paths.iter().any(|p| p == "other.tex"), "{paths:?}");
    assert!(!paths.iter().any(|p| p.contains(".litcius")), "{paths:?}");
}
