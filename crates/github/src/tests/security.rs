use super::account::walk;
use super::*;

fn no_token_on_disk(env: &Env) {
    for file in walk(&env.path("")) {
        let bytes = fs::read(&file).unwrap();
        assert!(
            !String::from_utf8_lossy(&bytes).contains(TOKEN),
            "token in {}",
            file.display()
        );
    }
}

fn basic_auth_seen(server: &Server) -> bool {
    server.requests().iter().any(|r| {
        r.authorization
            .as_deref()
            .is_some_and(|a| a.starts_with("Basic "))
    })
}

#[test]
fn smart_http_authenticates_and_leaks_nothing() {
    let env = Env::new(Transport::Http);
    env.connect();
    assert!(basic_auth_seen(&env.server));
    env.push_elsewhere(&[("other.tex", Some("o\n"))]);
    env.write("main.tex", "http\n");
    let status = env.now();
    assert_eq!(status.state, SyncState::Idle, "{status:?}");
    assert_eq!(env.remote_file("main.tex").unwrap(), b"http\n");
    assert_eq!(env.read("other.tex"), "o\n");
    assert!(env.server.requests().iter().any(|r| r.method == "POST"));
    no_token_on_disk(&env);
    assert!(!format!("{:?}", lock(&env.recorder.events)).contains(TOKEN));
}

#[test]
fn a_rejected_token_asks_for_sign_in_then_resumes() {
    let mut env = Env::new(Transport::Http);
    env.connect();
    let old = "ghp_revoked000000";
    *lock(&env.store.token) = Some(Token::new(old).unwrap());
    env.restart();
    env.write("main.tex", "later\n");
    let status = env.now();
    assert_eq!(status.state, SyncState::AuthRequired, "{status:?}");
    assert!(!format!("{status:?}").contains(old));
    assert_eq!(status.ahead, 1);
    env.sync.set_token(TOKEN).unwrap();
    eventually("the push", || env.remote_commits() == 2);
}

#[test]
fn hostile_project_settings_cannot_divert_the_token() {
    let env = Env::new(Transport::Http);
    env.connect();
    let attacker = Server::start(env.path("remotes"));
    let good = format!("{}/git/", env.server.url);
    let repo = Repository::open(env.root()).unwrap();
    let mut config = repo.config().unwrap();
    for (key, value) in [
        (format!("url.{}/git/.insteadOf", attacker.url), good.clone()),
        (
            format!("url.{}/git/.pushInsteadOf", attacker.url),
            good.clone(),
        ),
        ("http.proxy".into(), attacker.url.clone()),
        ("remote.origin.proxy".into(), attacker.url.clone()),
        ("http.sslVerify".into(), "false".into()),
        ("http.extraHeader".into(), "X-Evil: 1".into()),
        ("core.askPass".into(), "/bin/false".into()),
        ("credential.helper".into(), "!echo".into()),
    ] {
        config.set_str(&key, &value).unwrap();
    }
    env.write("main.tex", "safe\n");
    let status = env.now();
    assert_eq!(status.state, SyncState::Idle, "{status:?}");
    assert_eq!(env.remote_file("main.tex").unwrap(), b"safe\n");
    assert!(attacker.requests().is_empty());

    // A re-pointed remote stops sync instead of being followed.
    for key in ["remote.origin.pushurl", "remote.origin.url"] {
        config
            .set_str(key, &format!("{}/git/x.git", attacker.url))
            .unwrap();
        env.write("main.tex", key);
        let status = env.now();
        assert_eq!(status.state, SyncState::Error, "{status:?}");
        assert!(attacker.requests().is_empty());
        config
            .set_str(key, &format!("{good}alice/paper.git"))
            .unwrap();
    }
}

#[cfg(unix)]
#[test]
fn a_refused_push_is_reported_not_retried_forever() {
    use std::os::unix::fs::PermissionsExt as _;
    let env = Env::new(Transport::Http);
    env.connect();
    let hook = env.bare_path().join("hooks/pre-receive");
    fs::create_dir_all(hook.parent().unwrap()).unwrap();
    fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    env.write("main.tex", "refused\n");
    let status = env.now();
    assert_eq!(status.state, SyncState::Error, "{status:?}");
    assert!(status.message.unwrap().contains("refused the push"));
    assert_eq!(env.remote_commits(), 1);
}

#[test]
fn redirects_do_not_carry_credentials_away() {
    let env = Env::new(Transport::Http);
    env.connect();
    let other = Server::start(env.path("remotes"));
    lock(&env.server.behaviour).redirect_to = Some(other.url.clone());
    env.write("main.tex", "redirected\n");
    assert_ne!(env.now().state, SyncState::Idle);
    assert!(env.sync.set_token(TOKEN).is_err());
    assert!(other.requests().iter().all(|r| r.authorization.is_none()));
}

#[test]
fn only_github_over_https_receives_credentials() {
    let github = Endpoints::github();
    let url = github.repo_url("alice", "paper").unwrap();
    assert_eq!(url, "https://github.com/alice/paper.git");
    assert!(github.may_authenticate(&url, &url));
    for other in [
        "http://github.com/alice/paper.git",
        "https://github.com.evil.example/alice/paper.git",
        "https://evil.example/alice/paper.git",
        "https://user@github.com/alice/paper.git",
        "ssh://git@github.com/alice/paper.git",
    ] {
        assert!(!github.may_authenticate(other, &url), "{other}");
        assert!(!github.may_authenticate(other, other), "{other}");
    }
    assert!(github.repo_url("a/../b", "x").is_err());
}

#[cfg(unix)]
#[test]
fn hooks_filters_and_project_programs_are_never_run() {
    use std::os::unix::fs::PermissionsExt as _;
    let env = Env::new(Transport::File);
    let repo = Repository::init(env.root()).unwrap();
    let marker = env.path("ran");
    let script = format!("#!/bin/sh\ntouch {}\n", marker.display());
    for hook in [
        "pre-commit",
        "commit-msg",
        "post-commit",
        "pre-push",
        "post-checkout",
        "reference-transaction",
    ] {
        let path = env.root().join(".git/hooks").join(hook);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, &script).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    }
    let mut config = repo.config().unwrap();
    let touch = format!("touch {}", marker.display());
    for key in ["filter.evil.clean", "filter.evil.smudge", "core.fsmonitor"] {
        config.set_str(key, &touch).unwrap();
    }
    config.set_str("core.autocrlf", "true").unwrap();
    env.write(".gitattributes", "* text=auto eol=lf filter=evil\n");
    env.write("crlf.tex", "a\r\nb\r\n");
    env.sync.set_token(TOKEN).unwrap();
    env.write("main.tex", "x\r\n");
    env.sync.connect(P, "paper", true).unwrap();
    env.write("main.tex", "y\r\n");
    assert_eq!(env.now().state, SyncState::Idle);
    assert!(!marker.exists());
    let head = repo.head().unwrap().peel_to_tree().unwrap();
    let entry = head.get_path(Path::new("crlf.tex")).unwrap();
    let blob = repo.find_blob(entry.id()).unwrap();
    assert_eq!(blob.content(), b"a\r\nb\r\n");
}

#[test]
fn another_origin_is_left_alone() {
    let env = Env::new(Transport::File);
    let repo = Repository::init(env.root()).unwrap();
    repo.remote("origin", "https://example.org/theirs.git")
        .unwrap();
    let before = env.read(".git/config");
    env.sync.set_token(TOKEN).unwrap();
    let error = env.sync.connect(P, "paper", true).unwrap_err();
    assert_eq!(error.code, ErrorCode::Exists);
    assert!(!error.message.contains("example.org"));
    assert_eq!(env.read(".git/config"), before);
    assert!(!env.bare_path().exists());
}

#[test]
fn repositories_reaching_outside_the_project_are_refused() {
    let env = Env::new(Transport::File);
    env.sync.set_token(TOKEN).unwrap();
    let elsewhere = env.path("elsewhere");
    Repository::init(&elsewhere).unwrap();
    let refused = |what: &str| {
        let error = env.sync.connect(P, "paper", true).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidInput, "{what}: {error:?}");
        assert!(!env.bare_path().exists(), "{what}");
    };
    // A `.git` file pointing at another repository.
    env.write(
        ".git",
        &format!("gitdir: {}\n", elsewhere.join(".git").display()),
    );
    refused("gitdir file");
    fs::remove_file(env.root().join(".git")).unwrap();

    let repo = Repository::init(env.root()).unwrap();
    repo.config()
        .unwrap()
        .set_str("core.worktree", elsewhere.to_str().unwrap())
        .unwrap();
    refused("core.worktree");
    repo.config().unwrap().remove("core.worktree").unwrap();
    let objects = elsewhere.join(".git/objects");
    env.write(".git/objects/info/alternates", objects.to_str().unwrap());
    refused("alternates");
}

#[test]
fn a_parent_repository_is_not_touched() {
    let env = Env::new(Transport::File);
    env.sync.set_token(TOKEN).unwrap();
    let outer = Repository::init(env.path("projects")).unwrap();
    env.write("main.tex", "x\n");
    let mut index = outer.index().unwrap();
    index.add_path(Path::new("paper/main.tex")).unwrap();
    index.write().unwrap();
    let error = env.sync.connect(P, "paper", true).unwrap_err();
    assert_eq!(error.code, ErrorCode::InvalidInput);
    assert!(!env.root().join(".git").exists());
    // A parent that does not track the folder is no obstacle.
    index.clear().unwrap();
    index.write().unwrap();
    assert_eq!(
        env.sync.connect(P, "paper", true).unwrap().state,
        SyncState::Idle
    );
    assert!(outer.head().is_err());
}

#[test]
fn a_new_project_at_an_old_path_is_not_connected() {
    let env = Env::connected();
    fs::remove_dir_all(env.root()).unwrap();
    fs::create_dir(env.root()).unwrap();
    Repository::init(env.root()).unwrap();
    env.write("main.tex", "unrelated\n");
    env.sync.notify_saved(P, true).unwrap();
    assert_eq!(env.now().state, SyncState::Disconnected);
    assert_eq!(env.remote_commits(), 1);
}
