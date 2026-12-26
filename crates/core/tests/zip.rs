mod common;
use common::*;
use litcius_core::Code;
use serde_json::{json, Value};

/// A stored ZIP with raw name bytes and no UTF-8 flag, which no writer makes.
fn raw_zip(path: &std::path::Path, names: &[&[u8]]) {
    let ascii: Vec<String> = (0..names.len())
        .map(|i| format!("{i}{}", "_".repeat(names[i].len() - 1)))
        .collect();
    let entries: Vec<(&str, &[u8])> = ascii.iter().map(|n| (n.as_str(), &b"x"[..])).collect();
    zip(path, &entries, &[]);
    let mut bytes = std::fs::read(path).unwrap();
    for (from, to) in ascii.iter().zip(names) {
        let mut at = 0;
        while at + from.len() <= bytes.len() {
            if &bytes[at..at + from.len()] == from.as_bytes() {
                bytes[at..at + from.len()].copy_from_slice(to);
            }
            at += 1;
        }
    }
    std::fs::write(path, bytes).unwrap();
}

fn extract(e: &Env, id: &str, path: &str) -> litcius_core::Result<Value> {
    e.call(
        "fsExtractZip",
        json!({ "projectId": id, "path": path, "dir": "" }),
    )
}

fn files(root: &std::path::Path) -> Vec<String> {
    let mut found: Vec<String> = litcius_core::fsops::walk(root, None)
        .into_iter()
        .map(|(_, rel)| rel)
        .collect();
    found.sort();
    found
}

#[test]
fn unpacks_into_an_empty_project_without_taking_its_settings() {
    let e = env();
    let p = e.project("p", &[(".litcius/project.json", "{}")]);
    let root = e.root.join("p");
    zip(
        &root.join("paper.zip"),
        &[
            ("w/main.tex", b"\\documentclass{article}"),
            ("w/.litcius/project.json", b"{\"engine\":\"lualatex\"}"),
            ("w/.latexmkrc", b"system('x')"),
        ],
        &[("w/link", "/etc/passwd")],
    );
    let done = extract(&e, &p.id, "paper.zip").unwrap();
    assert_eq!(done["main"], "main.tex");
    assert_eq!(done["paths"], json!(["main.tex", ".latexmkrc"]));
    assert_eq!(files(&root), [".latexmkrc", "main.tex", "paper.zip"]);
    assert_eq!(
        std::fs::read_to_string(root.join(".litcius/project.json")).unwrap(),
        "{}"
    );
}

#[test]
fn never_overwrites() {
    let e = env();
    let p = e.project("p", &[("main.tex", "mine"), ("paper/main.tex", "older")]);
    zip(&e.root.join("p/paper.zip"), &[("main.tex", b"theirs")], &[]);
    let done = extract(&e, &p.id, "paper.zip").unwrap();
    assert_eq!(done["paths"], json!(["paper-2/main.tex"]));
    let read = |path: &str| std::fs::read_to_string(e.root.join("p").join(path)).unwrap();
    assert_eq!(read("main.tex"), "mine");
    assert_eq!(read("paper/main.tex"), "older");
    assert_eq!(read("paper-2/main.tex"), "theirs");
}

#[test]
fn a_refused_archive_leaves_nothing() {
    let e = env();
    let p = e.project("p", &[]);
    let root = e.root.join("p");
    for (name, entries) in [
        ("up.zip", vec![("ok.tex", "x"), ("../escape", "x")]),
        ("win.zip", vec![("a\\..\\..\\escape", "x")]),
        // fails while extracting, after the first file
        ("clash.zip", vec![("a", "x"), ("a/b", "x")]),
    ] {
        let entries: Vec<(&str, &[u8])> = entries.iter().map(|(n, d)| (*n, d.as_bytes())).collect();
        zip(&root.join(name), &entries, &[]);
        assert!(extract(&e, &p.id, name).is_err(), "{name}");
    }
    assert!(!e.root.join("escape").exists());
    let left: Vec<_> = std::fs::read_dir(&root)
        .unwrap()
        .map(|f| f.unwrap().file_name().into_string().unwrap())
        .filter(|n| !n.ends_with(".zip") && n != ".litcius")
        .collect();
    assert!(left.is_empty(), "{left:?}");
    let outside = json!({ "projectId": p.id, "path": "up.zip", "dir": ".." });
    assert_eq!(
        e.call("fsExtractZip", outside).unwrap_err().code,
        Code::InvalidPath
    );
}

#[test]
fn reads_windows_names_nested_archives_and_backslashes() {
    let e = env();
    let parent = e.path("");
    // "논문.tex" in CP949, then in UTF-8 without the flag
    raw_zip(
        &e.root.join("names.zip"),
        &[b"\xb3\xed\xb9\xae.tex", "그림.tex".as_bytes()],
    );
    let import = |archive: &str, name: &str| {
        e.core
            .project_import_zip(&e.path(archive), &parent, name)
            .unwrap();
        files(&e.root.join(name))
    };
    assert_eq!(import("names.zip", "names"), ["그림.tex", "논문.tex"]);

    zip(&e.root.join("inner.zip"), &[("w\\s\\a.tex", b"a")], &[]);
    let inner = std::fs::read(e.root.join("inner.zip")).unwrap();
    zip(&e.root.join("outer.zip"), &[("x/paper.zip", &inner)], &[]);
    assert_eq!(import("outer.zip", "nested"), ["s/a.tex"]);
}
