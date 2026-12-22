use serde_json::Value;

use super::*;

#[test]
fn repository_names_are_sanitized() {
    let name = |s| sanitize_repo_name(s);
    assert_eq!(
        name("My Thesis (final)").as_deref(),
        Some("My-Thesis-final")
    );
    assert_eq!(name("  paper.git ").as_deref(), Some("paper"));
    assert_eq!(name("../..").as_deref(), None);
    assert_eq!(name("논문").as_deref(), None);
    assert_eq!(name(&"a".repeat(300)).unwrap().len(), 100);
}

#[test]
fn connecting_creates_a_private_repository_and_pushes() {
    let env = Env::new(Transport::File);
    env.sync.set_token(TOKEN).unwrap();
    env.write("main.tex", "a\r\nb\r\n");
    env.write("out.aux", "junk");
    env.write(".litcius/trash/old.tex", "junk");
    let args = serde_json::json!({"projectId": P, "repoName": "paper"});
    let status = env.sync.dispatch("syncConnect", args).unwrap().unwrap();
    assert_eq!(status["state"], "idle", "{status}");
    assert_eq!(status["branch"], "main");
    assert_eq!(status["ahead"], 0);
    assert!(status["repoUrl"]
        .as_str()
        .unwrap()
        .ends_with("/alice/paper"));
    assert!(status["lastSyncedAt"].is_string());

    let requests = env.server.requests();
    let create = requests.iter().find(|r| r.path == "/user/repos").unwrap();
    let body: Value = serde_json::from_slice(&create.body).unwrap();
    assert_eq!(body["private"], true);
    assert_eq!(body["auto_init"], false);

    assert_eq!(env.remote_file("main.tex").unwrap(), b"a\r\nb\r\n");
    assert!(env.remote_file("out.aux").is_none());
    assert!(env.remote_file(".litcius/trash/old.tex").is_none());
    assert!(env.read(".gitignore").contains(".litcius/build/"));
    assert_eq!(env.remote_message(), "Initial commit");
    let bare = env.bare();
    let commit = bare.find_commit(env.remote_head()).unwrap();
    assert_eq!(commit.author().name().unwrap(), "alice");
    assert_eq!(
        commit.author().email().unwrap(),
        "42+alice@users.noreply.github.com"
    );
    assert!(!env.read(".git/config").contains(TOKEN));
    assert!(env.read(".git/config").contains("alice/paper.git"));
}

#[test]
fn respects_an_existing_identity_and_history() {
    let env = Env::new(Transport::File);
    let mut options = RepositoryInitOptions::new();
    options.initial_head("main").unwrap();
    let repo = Repository::init_opts(env.root(), &options).unwrap();
    let mut config = repo.config().unwrap();
    config.set_str("user.name", "Grace").unwrap();
    config.set_str("user.email", "grace@example.org").unwrap();
    env.connect();
    let bare = env.bare();
    let commit = bare.find_commit(env.remote_head()).unwrap();
    assert_eq!(commit.author().name().unwrap(), "Grace");
    assert_eq!(commit.author().email().unwrap(), "grace@example.org");
}

#[test]
fn a_taken_name_keeps_the_local_project_and_can_be_retried() {
    let env = Env::new(Transport::File);
    env.sync.set_token(TOKEN).unwrap();
    env.write("main.tex", "x\n");
    init_bare(&env.path("remotes/alice/taken.git"));
    let error = env.sync.connect(P, "taken", true).unwrap_err();
    assert_eq!(error.code, ErrorCode::Exists);
    assert_eq!(env.status().state, SyncState::Disconnected);
    assert_eq!(env.sync.log(P, None, 10).unwrap().len(), 1);
    assert_eq!(
        env.sync.connect(P, "paper", true).unwrap().state,
        SyncState::Idle
    );
    assert_eq!(env.remote_commits(), 1);
    assert_eq!(
        env.sync.connect(P, "other", true).unwrap_err().code,
        ErrorCode::Exists
    );
}

#[test]
fn a_failed_push_after_creation_resumes() {
    let env = Env::new(Transport::File);
    env.sync.set_token(TOKEN).unwrap();
    env.write("main.tex", "x\n");
    lock(&env.server.behaviour).create_missing = true;
    let status = env.sync.connect(P, "paper", true).unwrap();
    assert!(
        matches!(status.state, SyncState::Offline | SyncState::Syncing),
        "{status:?}"
    );
    assert_eq!(status.ahead, 1);
    init_bare(&env.bare_path());
    env.sync.connect(P, "paper", true).unwrap();
    eventually("the push", || env.status().state == SyncState::Idle);
    assert_eq!(env.remote_commits(), 1);
    let creations = env
        .server
        .requests()
        .iter()
        .filter(|r| r.path == "/user/repos")
        .count();
    assert_eq!(creations, 1);
}

#[test]
fn a_lost_reply_to_creation_is_recovered_only_when_safe() {
    let lost = || {
        let env = Env::new(Transport::File);
        env.sync.set_token(TOKEN).unwrap();
        env.write("main.tex", "x\n");
        lock(&env.server.behaviour).lose_create_reply = true;
        let error = env.sync.connect(P, "paper", true).unwrap_err();
        assert_eq!(error.code, ErrorCode::Io);
        env
    };
    // Ours: empty, private and new.
    let env = lost();
    let status = env.sync.connect(P, "paper", true).unwrap();
    assert_eq!(status.state, SyncState::Idle, "{status:?}");
    assert_eq!(env.remote_commits(), 1);

    // Older than the attempt.
    let env = lost();
    lock(&env.server.behaviour).created_at = "2001-01-01T00:00:00Z".into();
    let error = env.sync.connect(P, "paper", true).unwrap_err();
    assert_eq!(error.code, ErrorCode::Exists);

    // Not empty.
    let env = lost();
    let bare = env.bare();
    let who = git2::Signature::now("Bob", "bob@example.org").unwrap();
    let tree = bare
        .find_tree(bare.treebuilder(None).unwrap().write().unwrap())
        .unwrap();
    bare.commit(Some("refs/heads/other"), &who, &who, "x", &tree, &[])
        .unwrap();
    let error = env.sync.connect(P, "paper", true).unwrap_err();
    assert_eq!(error.code, ErrorCode::Exists);

    // Never attempted by us: a plain name clash stays one.
    let env = Env::new(Transport::File);
    env.sync.set_token(TOKEN).unwrap();
    init_bare(&env.bare_path());
    for _ in 0..2 {
        let error = env.sync.connect(P, "paper", true).unwrap_err();
        assert_eq!(error.code, ErrorCode::Exists);
    }
}

#[test]
fn needs_a_sign_in() {
    let env = Env::new(Transport::File);
    let error = env.sync.connect(P, "paper", true).unwrap_err();
    assert_eq!(error.code, ErrorCode::InvalidInput);
    let reason = serde_json::json!({"reason": "authRequired"});
    assert_eq!(error.detail, Some(reason.clone()));
    let rejected = env.sync.set_token("ghp_nope").unwrap_err();
    assert_eq!(rejected.detail, Some(reason));
    assert!(!env.root().join(".git").exists());
}

#[test]
fn history_can_be_read() {
    let env = Env::connected();
    env.write("main.tex", "changed\n");
    env.write("other.tex", "o\n");
    env.now();
    let log = env.sync.log(P, None, 10).unwrap();
    assert_eq!(log.len(), 2);
    assert_eq!(log[0].short_id.len(), 7);
    assert_eq!(log[0].author, "alice");
    assert_eq!(env.sync.log(P, Some("other.tex"), 10).unwrap().len(), 1);
    assert_eq!(env.sync.log(P, None, 1).unwrap().len(), 1);
    let old = env.sync.read_file(P, &log[1].id, "main.tex").unwrap();
    assert_eq!(old.text, "one\ntwo\nthree\n");
    let missing = env.sync.read_file(P, &log[1].id, "other.tex").unwrap_err();
    assert_eq!(missing.code, ErrorCode::NotFound);
    assert!(env.sync.read_file(P, &log[1].id, "../x").is_err());
}
