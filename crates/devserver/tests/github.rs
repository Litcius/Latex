//! Core and GitHub sync together, through the development server and its fake
//! GitHub. Nothing leaves this computer.

use litcius_devserver::{serve_with, Config, Github, Target, MOCK_TOKEN};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

struct Server {
    port: u16,
    dir: tempfile::TempDir,
    events: Arc<Mutex<Vec<(String, Value)>>>,
    _runtime: tokio::runtime::Runtime,
}

impl Server {
    fn start() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let config = Config {
            token: "t".into(),
            origin: None,
            static_dir: None,
            port: 0,
        };
        let options = litcius_core::CoreOptions {
            data_dir: dir.path().join("data"),
            os_trash: false,
            ..Default::default()
        };
        let github = Github {
            memory_tokens: true,
            mock_doi: false,
            mock_zotero: false,
            update_api: None,
            target: Target::Mock,
        };
        let (port, server) = runtime
            .block_on(serve_with(config, options, github))
            .unwrap();
        runtime.spawn(server);

        let events = Arc::new(Mutex::new(Vec::new()));
        let seen = events.clone();
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(stream, "GET /events?token=t HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        let mut lines = BufReader::new(stream).lines();
        assert!(lines.next().unwrap().unwrap().contains("200"));
        std::thread::spawn(move || {
            let mut name = String::new();
            for line in lines.map_while(Result::ok) {
                if let Some(event) = line.strip_prefix("event: ") {
                    name = event.to_string();
                } else if let Some(data) = line.strip_prefix("data: ") {
                    if let Ok(value) = serde_json::from_str(data) {
                        seen.lock().unwrap().push((name.clone(), value));
                    }
                }
            }
        });
        Self {
            port,
            dir,
            events,
            _runtime: runtime,
        }
    }

    fn call(&self, name: &str, args: Value) -> (u16, Value) {
        let body = args.to_string();
        let mut s = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
        write!(
            s,
            "POST /rpc/{name} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nX-Litcius-Token: t\r\n\
             Content-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        let status = out[9..12].parse().unwrap();
        let body = out.split_once("\r\n\r\n").unwrap().1;
        (status, serde_json::from_str(body).unwrap_or(Value::Null))
    }

    fn ok(&self, name: &str, args: Value) -> Value {
        let (status, value) = self.call(name, args);
        assert_eq!(status, 200, "{name}: {value}");
        value
    }

    /// Creates a signed-in, connected project and returns its id and folder.
    fn connected(&self) -> (String, PathBuf) {
        self.ok("githubSetToken", json!({ "token": MOCK_TOKEN }));
        let parent = self.dir.path().to_str().unwrap();
        let info = self.ok(
            "projectCreate",
            json!({ "parent": parent, "name": "paper", "template": "blank" }),
        );
        let id = info["id"].as_str().unwrap().to_string();
        let status = self.ok(
            "syncConnect",
            json!({ "projectId": id, "repoName": "paper" }),
        );
        assert_eq!(status["state"], "idle", "{status}");
        (id, PathBuf::from(info["root"].as_str().unwrap()))
    }

    fn remote(&self) -> Value {
        self.ok("mockGithubRead", json!({ "repo": "paper" }))
    }

    fn write(&self, id: &str, path: &str, text: &str, base: Value) -> (u16, Value) {
        self.call(
            "fsWriteText",
            json!({ "projectId": id, "path": path, "text": text, "baseRev": base }),
        )
    }
}

fn eventually(what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(20);
    while !done() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// The fake must read a request before answering it, also when the body
/// arrives after the headers. Otherwise the reply is lost to a reset.
#[test]
fn the_fake_github_waits_for_the_request_body() {
    let server = Server::start();
    let code = server.ok("githubDeviceStart", json!({}));
    let url = code["verificationUri"].as_str().unwrap();
    let address = url
        .strip_prefix("http://")
        .unwrap()
        .split('/')
        .next()
        .unwrap();
    for path in ["/login/device/code", "/login/oauth/access_token"] {
        let mut stream = TcpStream::connect(address).unwrap();
        write!(
            stream,
            "POST {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: 2\r\n\r\n"
        )
        .unwrap();
        stream
            .set_read_timeout(Some(Duration::from_millis(300)))
            .unwrap();
        assert!(
            stream.read(&mut [0; 1]).is_err(),
            "{path} answered before reading the body"
        );
        stream.set_read_timeout(None).unwrap();
        stream.write_all(b"{}").unwrap();
        let mut reply = String::new();
        stream.read_to_string(&mut reply).unwrap();
        assert!(reply.starts_with("HTTP/1.1 200"), "{reply}");
    }
}

#[test]
fn sync_works_end_to_end() {
    let server = Server::start();
    let (status, error) = server.call("syncConnect", json!({ "projectId": "x", "repoName": "p" }));
    assert_eq!((status, &error["code"]), (404, &json!("notFound")));
    assert_eq!(
        server.ok("githubAuthStatus", json!({}))["deviceFlowAvailable"],
        true
    );
    let code = server.ok("githubDeviceStart", json!({}));
    assert_eq!(code["userCode"], "MOCK-1234");
    assert_eq!(
        server.ok("githubDevicePoll", json!({}))["state"],
        "authorized"
    );
    server.ok("githubSignOut", json!({}));
    let (status, error) = server.call("githubSetToken", json!({ "token": "ghp_wrong" }));
    assert_eq!(status, 400);
    assert_eq!(error["detail"]["reason"], "authRequired", "{error}");

    let (id, root) = server.connected();
    let project = json!({ "projectId": id });
    assert_eq!(server.remote()["private"], true);
    server.ok(
        "syncSetConfig",
        json!({ "projectId": id, "config": { "auto": true, "quietSecs": 1, "maxWaitSecs": 2 } }),
    );

    // Structural changes sync without a reported save; the config is committed.
    server.ok(
        "fsRename",
        json!({ "projectId": id, "from": "main.tex", "to": "paper.tex" }),
    );
    let mut config = server.ok("projectOpen", json!({ "root": root }))["config"].clone();
    config["rootDocument"] = json!("paper.tex");
    server.ok(
        "projectSetConfig",
        json!({ "projectId": id, "config": config }),
    );
    eventually("the rename and config", || {
        let files = &server.remote()["files"];
        files["paper.tex"].is_string()
            && files.get("main.tex").is_none()
            && files[".litcius/project.json"].is_string()
    });

    // A commit from another device is merged, snapshotted and announced.
    server.events.lock().unwrap().clear();
    server.ok(
        "mockGithubPush",
        json!({ "repo": "paper", "files": [{ "path": "other.tex", "text": "there\n" }] }),
    );
    assert_eq!(server.ok("syncNow", project.clone())["state"], "idle");
    assert_eq!(
        std::fs::read_to_string(root.join("other.tex")).unwrap(),
        "there\n"
    );
    eventually("fsChanged", || {
        server.events.lock().unwrap().iter().any(|(name, value)| {
            name == "fsChanged"
                && value["paths"]
                    .as_array()
                    .unwrap()
                    .contains(&json!("other.tex"))
        })
    });
    assert!(server
        .events
        .lock()
        .unwrap()
        .iter()
        .any(|(name, value)| name == "syncChanged" && value["state"] == "syncing"));
    let snapshots = server.ok("snapshotList", project.clone());
    assert_eq!(snapshots[0]["label"], "Before merging changes from GitHub");

    // Offline, then closing, then online again and reopening.
    server.ok("mockGithubSetOnline", json!({ "online": false }));
    server.write(&id, "offline.tex", "later\n", Value::Null);
    assert_eq!(server.ok("syncNow", project.clone())["state"], "offline");
    server.ok("projectClose", project.clone());
    server.ok("mockGithubSetOnline", json!({ "online": true }));
    assert!(server.remote()["files"].get("offline.tex").is_none());
    server.ok("projectOpen", json!({ "root": root }));
    eventually("the push after reopening", || {
        server.remote()["files"]["offline.tex"] == "later\n"
    });

    // Closing commits and pushes what is pending at once.
    server.ok(
        "syncSetConfig",
        json!({ "projectId": id, "config": { "auto": true, "quietSecs": 600, "maxWaitSecs": 600 } }),
    );
    server.write(&id, "closing.tex", "bye\n", Value::Null);
    server.ok("projectClose", project);
    assert_eq!(server.remote()["files"]["closing.tex"], "bye\n");

    // Importing an archive never turns sync on.
    server.ok("projectOpen", json!({ "root": root }));
    let zip = server.dir.path().join("p.zip");
    server.ok("projectExportZip", json!({ "projectId": id, "dest": zip }));
    let imported = server.ok(
        "projectImportZip",
        json!({ "zipPath": zip, "parent": server.dir.path(), "name": "copy" }),
    );
    let status = server.ok("syncStatus", json!({ "projectId": imported["id"] }));
    assert_eq!(status["state"], "disconnected");
    let (_, error) = server.call("syncNope", json!({}));
    assert_eq!(error["code"], "notFound");
}

/// Commits on the remote's `main` with a compare-and-swap, so that it never
/// discards a push that arrives meanwhile.
fn edit_remote_header(bare: &std::path::Path, n: u32) {
    let repo = git2::Repository::open_bare(bare).unwrap();
    loop {
        let parent = repo
            .find_commit(repo.refname_to_id("refs/heads/main").unwrap())
            .unwrap();
        let tree = parent.tree().unwrap();
        let entry = tree
            .get_name("main.tex")
            .expect("the remote has no main.tex: a sync pushed its deletion");
        let old =
            String::from_utf8(repo.find_blob(entry.id()).unwrap().content().to_vec()).unwrap();
        let rest = old.split_once('\n').unwrap().1;
        let blob = repo.blob(format!("header {n}\n{rest}").as_bytes()).unwrap();
        let mut builder = repo.treebuilder(Some(&tree)).unwrap();
        builder.insert("main.tex", blob, 0o100_644).unwrap();
        let tree = repo.find_tree(builder.write().unwrap()).unwrap();
        let who = git2::Signature::now("Other", "other@example.org").unwrap();
        let result = repo.commit(
            Some("refs/heads/main"),
            &who,
            &who,
            "header",
            &tree,
            &[&parent],
        );
        if result.is_ok() {
            return;
        }
    }
}

/// What the two sides of a merge hold, and how they got there, for a failure
/// that only happens on one system.
fn history(root: &std::path::Path) -> String {
    let repo = git2::Repository::open(root).unwrap();
    let ours = repo.refname_to_id("refs/heads/main").unwrap();
    let mut out = String::new();
    let mut show = |label: &str, id: git2::Oid| {
        let commit = repo.find_commit(id).unwrap();
        let tree = commit.tree().unwrap();
        let text = tree.get_name("main.tex").map(|e| {
            String::from_utf8_lossy(repo.find_blob(e.id()).unwrap().content())
                .replace("filler\n", "")
        });
        out += &format!("{label} {id} {:?}: main.tex = {text:?}\n", commit.message());
    };
    show("ours", ours);
    if let Ok(theirs) = repo.refname_to_id("refs/litcius/theirs") {
        show("theirs", theirs);
        if let Ok(base) = repo.merge_base(ours, theirs) {
            show("base", base);
        }
        let mut walk = repo.revwalk().unwrap();
        walk.push(ours).unwrap();
        walk.push(theirs).unwrap();
        walk.set_sorting(git2::Sort::TOPOLOGICAL).unwrap();
        for (n, id) in walk.take(8).enumerate() {
            show(&format!("history[{n}]"), id.unwrap());
        }
    }
    out
}

#[test]
fn a_merge_that_cannot_move_the_branch_is_not_taken_for_a_local_change() {
    let server = Server::start();
    let (id, root) = server.connected();
    let base = server.ok("fsReadText", json!({ "projectId": id, "path": "main.tex" }));
    let filler = "filler\n".repeat(20);
    let start = format!("header 0\n{filler}footer 0\n");
    assert_eq!(
        server.write(&id, "main.tex", &start, base["rev"].clone()).0,
        200
    );
    server.ok("syncNow", json!({ "projectId": id }));
    let bare = server
        .dir
        .path()
        .join("data/mock-github/remotes/mock-user/paper.git");

    // What another program holding the branch file does, as scanners can.
    let lock = root.join(".git/refs/heads/main.lock");
    std::fs::write(&lock, "").unwrap();
    edit_remote_header(&bare, 1);
    let status = server.ok("syncNow", json!({ "projectId": id }));
    assert_ne!(status["state"], "idle", "{status}");
    let merged = std::fs::read_to_string(root.join("main.tex")).unwrap();
    assert!(merged.starts_with("header 1\n"), "{merged}");
    std::fs::remove_file(&lock).unwrap();
    edit_remote_header(&bare, 2);
    let status = server.ok("syncNow", json!({ "projectId": id }));
    assert_eq!(status["state"], "idle", "{status}");
    let local = std::fs::read_to_string(root.join("main.tex")).unwrap();
    assert!(local.starts_with("header 2\n"), "{local}");
}

#[test]
fn saves_and_merges_at_once_lose_nothing_and_do_not_deadlock() {
    let (done, finished) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        stress();
        let _ = done.send(());
    });
    // A deadlock shows up as a timeout, a failed assertion as a disconnect.
    finished
        .recv_timeout(Duration::from_secs(90))
        .expect("the stress run did not finish");
}

fn stress() {
    let server = Arc::new(Server::start());
    let (id, root) = server.connected();
    let filler = "filler\n".repeat(20);
    let read =
        |server: &Server| server.ok("fsReadText", json!({ "projectId": id, "path": "main.tex" }));
    let base = read(&server)["rev"].clone();
    let start = format!("header 0\n{filler}footer 0\n");
    assert_eq!(server.write(&id, "main.tex", &start, base).0, 200);
    server.ok("syncNow", json!({ "projectId": id }));
    let bare = server
        .dir
        .path()
        .join("data/mock-github/remotes/mock-user/paper.git");

    const SAVES: u32 = 60;
    const REMOTE: u32 = 25;
    // The two are paced against each other, so that they interleave however
    // fast the machine is: every remote change is followed by a local save
    // before the sync asked for here, and the saves do not run far ahead.
    let saved = AtomicU32::new(0);
    let rounds = AtomicU32::new(0);
    // What failed syncs reported, to explain a low merge count.
    let problems = Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        scope.spawn(|| {
            for n in 1..=SAVES {
                eventually("the remote to catch up", || {
                    n <= rounds.load(Ordering::SeqCst) * 3 + 1
                });
                loop {
                    let file = read(&server);
                    let text = file["text"].as_str().unwrap();
                    let (body, _) = text.rsplit_once("footer ").unwrap();
                    let new = format!("{body}footer {n}\n");
                    let (status, error) = server.write(&id, "main.tex", &new, file["rev"].clone());
                    if status == 200 {
                        break;
                    }
                    // A merge got in between: the usual revision check.
                    assert_eq!(error["code"], "conflict", "{error}");
                }
                server.ok(
                    "syncNotifySaved",
                    json!({ "projectId": id, "manual": true }),
                );
                saved.store(n, Ordering::SeqCst);
                if n % 10 == 0 {
                    server.ok("snapshotCreate", json!({ "projectId": id, "label": null }));
                }
                std::thread::sleep(Duration::from_millis(15));
            }
        });
        scope.spawn(|| {
            for n in 1..=REMOTE {
                let before = saved.load(Ordering::SeqCst);
                rounds.store(n, Ordering::SeqCst);
                edit_remote_header(&bare, n);
                eventually("a local save", || {
                    before == SAVES || saved.load(Ordering::SeqCst) > before
                });
                let status = server.ok("syncNow", json!({ "projectId": id }));
                if status["state"] != "idle" && status["state"] != "pending" {
                    problems.lock().unwrap().push(status);
                }
            }
            // Lets the saves finish when they outnumber three per round.
            rounds.store(SAVES, Ordering::SeqCst);
        });
    });
    eventually("everything to be synced", || {
        let status = server.ok("syncNow", json!({ "projectId": id }));
        assert_ne!(
            status["state"],
            "conflict",
            "{status}\n{}\nsyncs reported {:?}",
            history(&root),
            problems.lock().unwrap()
        );
        status["state"] == "idle"
    });
    let local = std::fs::read_to_string(root.join("main.tex")).unwrap();
    assert_eq!(local, format!("header {REMOTE}\n{filler}footer {SAVES}\n"));
    let remote = server.remote();
    assert_eq!(remote["files"]["main.tex"], local);
    // The two really did interleave.
    let merges = remote["commits"].as_array().unwrap();
    let merges = merges
        .iter()
        .filter(|m| m.as_str().unwrap().starts_with("Merge changes"))
        .count();
    assert!(
        merges > 3,
        "only {merges} merges; syncs reported {:?}",
        problems.lock().unwrap()
    );
}
