use super::*;

#[test]
fn autosaves_are_grouped_and_manual_saves_are_immediate() {
    let env = Env::connected();
    env.config(15, 200); // 600 ms of quiet, 8 s at most
    for (i, name) in ["main.tex", "chapters/intro.tex"].iter().enumerate() {
        env.write(name, &format!("v{i}\n"));
        let before = Instant::now();
        env.sync.notify_saved(P, false).unwrap();
        assert!(before.elapsed() < Duration::from_millis(200));
        std::thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(env.status().state, SyncState::Pending);
    assert_eq!(env.remote_commits(), 1);
    eventually("the grouped commit", || env.remote_commits() == 2);
    assert_eq!(env.remote_message(), "Update chapters/intro.tex, main.tex");

    env.config(3000, 3000);
    env.write("main.tex", "manual\n");
    env.sync.notify_saved(P, true).unwrap();
    eventually("the manual save", || env.remote_commits() == 3);
    assert_eq!(env.remote_message(), "Update main.tex");

    // Nothing changed: no empty commit.
    env.sync.notify_saved(P, true).unwrap();
    assert!(env.sync.flush(P, Duration::from_secs(5)).unwrap());
    assert_eq!(env.remote_commits(), 3);
    eventually("idle", || env.status().state == SyncState::Idle);
    assert!(lock(&env.recorder.events)
        .iter()
        .any(|e| e.state == SyncState::Syncing));
}

#[test]
fn continuous_typing_is_committed_after_the_maximum_wait() {
    let env = Env::connected();
    env.config(15, 20); // 600 ms of quiet, 800 ms at most
    let started = Instant::now();
    let mut i = 0;
    while env.remote_commits() == 1 {
        assert!(
            started.elapsed() < Duration::from_secs(8),
            "never committed"
        );
        i += 1;
        env.write("main.tex", &format!("{i}\n"));
        env.sync.notify_saved(P, false).unwrap();
        std::thread::sleep(Duration::from_millis(100));
    }
    assert!(started.elapsed() >= Duration::from_millis(700));
}

#[test]
fn flush_and_shutdown_commit_what_is_pending() {
    let env = Env::connected();
    env.config(3000, 3000);
    env.write("main.tex", "closing\n");
    env.sync.notify_saved(P, false).unwrap();
    assert!(env.sync.flush(P, Duration::from_secs(5)).unwrap());
    assert_eq!(env.remote_commits(), 2);
    env.write("main.tex", "quitting\n");
    env.sync.notify_saved(P, false).unwrap();
    assert!(env.sync.shutdown(Duration::from_secs(5)));
    assert_eq!(env.remote_commits(), 3);
}

#[test]
fn offline_saves_are_sent_when_the_network_returns() {
    let env = Env::connected();
    let away = env.path("remotes/away");
    fs::rename(env.bare_path(), &away).unwrap();
    env.write("main.tex", "offline 1\n");
    env.sync.notify_saved(P, true).unwrap();
    eventually("offline", || env.status().state == SyncState::Offline);
    assert_eq!(env.status().ahead, 1);
    env.write("main.tex", "offline 2\n");
    env.sync.notify_saved(P, true).unwrap();
    eventually("a second local commit", || env.status().ahead == 2);
    fs::rename(&away, env.bare_path()).unwrap();
    eventually("the automatic retry", || {
        env.status().state == SyncState::Idle
    });
    assert_eq!(env.remote_commits(), 3);
}

#[test]
fn waiting_commits_are_sent_after_a_restart() {
    let mut env = Env::connected();
    let away = env.path("remotes/away");
    fs::rename(env.bare_path(), &away).unwrap();
    env.write("main.tex", "before restart\n");
    env.now();
    env.sync.shutdown(Duration::from_secs(5));
    fs::rename(&away, env.bare_path()).unwrap();
    env.restart();
    assert_eq!(env.remote_commits(), 1);
    assert_eq!(env.status().ahead, 1); // looking at the status resumes
    eventually("the push", || env.remote_commits() == 2);

    // Edits never announced (a crash) are picked up on open.
    env.write("main.tex", "crashed\n");
    env.restart();
    env.sync.resume(P).unwrap();
    eventually("the recovery commit", || env.remote_commits() == 3);
}

#[test]
fn saves_are_still_committed_after_signing_out() {
    let env = Env::connected();
    env.sync.sign_out().unwrap();
    env.write("main.tex", "signed out\n");
    let status = env.now();
    assert_eq!(status.state, SyncState::AuthRequired, "{status:?}");
    assert_eq!(status.ahead, 1);
    env.sync.set_token(TOKEN).unwrap();
    eventually("the push", || env.remote_commits() == 2);
}

#[test]
fn pausing_stops_automatic_sync_only() {
    let env = Env::connected();
    let paused = SyncConfig {
        auto: false,
        quiet_secs: 1,
        max_wait_secs: 1,
    };
    env.sync.set_config(P, paused).unwrap();
    env.write("main.tex", "paused\n");
    env.sync.notify_saved(P, true).unwrap();
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(env.status().state, SyncState::Paused);
    assert_eq!(env.remote_commits(), 1);
    env.now();
    assert_eq!(env.remote_commits(), 2);
    env.write("main.tex", "resumed\n");
    env.config(1, 1);
    eventually("the push after resuming", || env.remote_commits() == 3);
    let backwards = SyncConfig {
        auto: true,
        quiet_secs: 9,
        max_wait_secs: 1,
    };
    assert!(env.sync.set_config(P, backwards).is_err());
}

#[test]
fn changes_are_described_and_tracked_faithfully() {
    let env = Env::connected();
    for i in 0..7 {
        env.write(&format!("s/{i}.tex"), &format!("{i}\n"));
    }
    env.now();
    assert_eq!(env.remote_message(), "Add 7 files");

    fs::rename(env.root().join("s/0.tex"), env.root().join("renamed.tex")).unwrap();
    fs::remove_file(env.root().join("s/1.tex")).unwrap();
    env.now();
    assert_eq!(env.remote_message(), "Update renamed.tex, s/0.tex, s/1.tex");
    assert!(env.remote_file("s/0.tex").is_none());
    assert!(env.remote_file("renamed.tex").is_some());

    let root = env.root();
    fs::rename(root.join("renamed.tex"), root.join("Renamed.tex")).unwrap();
    env.now();
    assert!(env.remote_file("renamed.tex").is_none());
    assert!(env.remote_file("Renamed.tex").is_some());

    // Ignored files stay out, unless already tracked.
    env.write(".gitignore", "secret/\ns/\n");
    env.write("secret/key.txt", "k");
    env.write("s/2.tex", "still tracked\n");
    env.write("s/new.tex", "ignored\n");
    env.now();
    assert!(env.remote_file("secret/key.txt").is_none());
    assert!(env.remote_file("s/new.tex").is_none());
    assert_eq!(env.remote_file("s/2.tex").unwrap(), b"still tracked\n");
}

#[test]
fn large_files_are_skipped_and_reported() {
    let env = Env::connected();
    env.write("data.bin", "small");
    env.now();
    env.write("data.bin", &"x".repeat(5000));
    env.write("huge.bin", &"x".repeat(5000));
    env.write("main.tex", "edited\n");
    let status = env.now();
    assert_eq!(status.state, SyncState::Idle, "{status:?}");
    assert_eq!(status.skipped, ["data.bin", "huge.bin"]);
    // The earlier small version is kept rather than deleted.
    assert_eq!(env.remote_file("data.bin").unwrap(), b"small");
    assert!(env.remote_file("huge.bin").is_none());
    assert_eq!(env.remote_message(), "Update main.tex");
}

#[cfg(unix)]
#[test]
fn links_are_not_followed() {
    let env = Env::connected();
    fs::create_dir(env.path("outside")).unwrap();
    fs::write(env.path("outside/private.txt"), "private").unwrap();
    std::os::unix::fs::symlink(env.path("outside"), env.root().join("link")).unwrap();
    env.now();
    let bare = env.bare();
    let tree = bare.find_commit(env.remote_head()).unwrap().tree().unwrap();
    let entry = tree.get_path(Path::new("link")).unwrap();
    assert_eq!(entry.filemode(), 0o120_000);
    assert!(tree.get_path(Path::new("link/private.txt")).is_err());
}
