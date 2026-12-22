//! Two processes writing the same workspace.
mod common;
use common::*;
use litcius_workspace::*;

const CHILD: &str = "LITCIUS_WORKSPACE_WRITER";
const WRITES: u64 = 40;

fn add_one(ws: &Workspace) -> u64 {
    let mut conflicts = 0;
    loop {
        let mut found = ws.manifest("counter").unwrap().unwrap();
        let count = found.value.extra["count"].as_u64().unwrap();
        found.value.extra.insert("count".into(), (count + 1).into());
        match ws.save_manifest(&found.value, Some(&found.revision)) {
            Ok(_) => return conflicts,
            Err(e) if e.code == Code::Conflict => conflicts += 1,
            Err(e) => panic!("{e}"),
        }
    }
}

#[test]
fn writer_process() {
    let Ok(root) = std::env::var(CHILD) else {
        return;
    };
    let ws = Workspace::open(root).unwrap();
    (0..WRITES).for_each(|_| {
        add_one(&ws);
    });
    for i in 0..10 {
        let text = format!("{i}");
        let id = format!("out-{}", std::process::id());
        let path = format!("results/{id}.txt");
        run(&ws, &[(manifest(&id, "table", &path, &["data"]), &text)]).unwrap();
    }
}

#[test]
fn two_processes_never_lose_or_tear_an_update() {
    let (tmp, ws) = small();
    put(tmp.path(), "counter.txt", "c");
    let mut counter = manifest("counter", "table", "counter.txt", &[]);
    counter.extra.insert("count".into(), 0.into());
    ws.register(counter).unwrap();
    let children: Vec<_> = (0..2)
        .map(|_| {
            std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "writer_process", "--nocapture"])
                .env(CHILD, tmp.path())
                .stdout(std::process::Stdio::null())
                .spawn()
                .unwrap()
        })
        .collect();
    for mut child in children {
        assert!(child.wait().unwrap().success());
    }
    let found = ws.manifest("counter").unwrap().unwrap();
    assert_eq!(found.value.extra["count"], 2 * WRITES);
    assert!(!ws.publication_pending().unwrap());
    let report = ws.status().unwrap();
    assert_eq!(report.artifacts.len(), 4);
    assert!(report.problems.is_empty(), "{:?}", report.problems);
    assert!(report.artifacts.values().all(|a| a.state == State::Current));
}
