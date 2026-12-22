use super::*;

fn parents(env: &Env) -> usize {
    let bare = env.bare();
    let commit = bare.find_commit(env.remote_head()).unwrap();
    commit.parent_count()
}

#[test]
fn remote_changes_are_fast_forwarded() {
    let env = Env::connected();
    env.push_elsewhere(&[
        ("main.tex", Some("theirs\r\n")),
        ("sub/new.tex", Some("n\n")),
    ]);
    let status = env.now();
    assert_eq!(status.state, SyncState::Idle, "{status:?}");
    assert_eq!(env.read("main.tex"), "theirs\r\n");
    assert_eq!(env.read("sub/new.tex"), "n\n");
    let mut changed = lock(&env.recorder.changed).clone();
    changed.sort();
    assert_eq!(changed, ["main.tex", "sub/new.tex"]);
    assert_eq!(*lock(&env.recorder.snapshots), 1);
    assert_eq!(env.remote_commits(), 2);
    env.push_elsewhere(&[("sub/new.tex", None)]);
    env.now();
    assert!(!env.root().join("sub").exists());
    // The index matches, so the user's own Git sees a clean tree.
    let repo = Repository::open(env.root()).unwrap();
    assert!(repo.statuses(None).unwrap().is_empty());
}

#[test]
fn files_and_folders_can_swap_places() {
    let env = Env::connected();
    env.push_elsewhere(&[("x", Some("file\n"))]);
    env.now();
    env.push_elsewhere(&[("x", None), ("x/y.tex", Some("nested\n"))]);
    assert_eq!(env.now().state, SyncState::Idle);
    assert_eq!(env.read("x/y.tex"), "nested\n");
    env.push_elsewhere(&[("x/y.tex", None), ("x", Some("file again\n"))]);
    assert_eq!(env.now().state, SyncState::Idle);
    assert_eq!(env.read("x"), "file again\n");
}

#[test]
fn separate_edits_merge_cleanly() {
    let env = Env::connected();
    env.push_elsewhere(&[("main.tex", Some("ONE\ntwo\nthree\n"))]);
    env.write("main.tex", "one\ntwo\nTHREE\n");
    env.write("local.tex", "l\n");
    let status = env.now();
    assert_eq!(status.state, SyncState::Idle, "{status:?}");
    assert_eq!(env.read("main.tex"), "ONE\ntwo\nTHREE\n");
    assert_eq!(env.remote_file("main.tex").unwrap(), b"ONE\ntwo\nTHREE\n");
    assert_eq!(env.remote_file("local.tex").unwrap(), b"l\n");
    assert_eq!(parents(&env), 2);
    assert_eq!(*lock(&env.recorder.snapshots), 1);
}

fn conflicted() -> Env {
    let env = Env::connected();
    env.push_elsewhere(&[("main.tex", Some("theirs\n")), ("extra.tex", Some("e\n"))]);
    env.write("main.tex", "ours\n");
    let status = env.now();
    assert_eq!(status.state, SyncState::Conflict, "{status:?}");
    assert_eq!(status.conflicts, ["main.tex"]);
    env
}

#[test]
fn overlapping_edits_pause_sync_and_touch_nothing() {
    let env = conflicted();
    assert_eq!(env.read("main.tex"), "ours\n");
    assert!(!env.root().join("extra.tex").exists());
    assert_eq!(*lock(&env.recorder.snapshots), 0);
    let both = env.sync.conflict_read(P, "main.tex").unwrap();
    assert_eq!(both.base.as_deref(), Some("one\ntwo\nthree\n"));
    assert_eq!(both.ours.as_deref(), Some("ours\n"));
    assert_eq!(both.theirs.as_deref(), Some("theirs\n"));
    assert!(env.sync.conflict_read(P, "extra.tex").is_err());
    let remote = env.remote_head();
    env.write("main.tex", "ours, edited\n");
    env.sync.notify_saved(P, true).unwrap();
    assert_eq!(env.now().state, SyncState::Conflict);
    assert_eq!(env.remote_head(), remote);
    assert_eq!(env.read("main.tex"), "ours, edited\n");
    let error = env.sync.conflict_resolve(P, &[]).unwrap_err();
    assert_eq!(error.code, ErrorCode::InvalidInput);
}

fn resolution(path: &str, choice: Choice, text: Option<&str>) -> Resolution {
    Resolution {
        path: path.into(),
        choice,
        text: text.map(str::to_owned),
    }
}

#[test]
fn every_resolution_makes_a_merge_commit() {
    for (choice, text, expected) in [
        (Choice::Ours, None, "ours\n"),
        (Choice::Theirs, None, "theirs\n"),
        (Choice::Merged, Some("both\r\n"), "both\r\n"),
    ] {
        let env = conflicted();
        let theirs = env.remote_head();
        let status = env
            .sync
            .conflict_resolve(P, &[resolution("main.tex", choice, text)])
            .unwrap();
        assert_eq!(status.state, SyncState::Idle, "{status:?}");
        assert!(status.conflicts.is_empty());
        assert_eq!(env.read("main.tex"), expected);
        assert_eq!(env.read("extra.tex"), "e\n");
        assert_eq!(env.remote_file("main.tex").unwrap(), expected.as_bytes());
        assert_eq!(parents(&env), 2);
        assert!(env
            .bare()
            .graph_descendant_of(env.remote_head(), theirs)
            .unwrap());
    }
}

#[test]
fn delete_against_modify_asks_the_user() {
    for (choice, survives) in [(Choice::Ours, false), (Choice::Theirs, true)] {
        let env = Env::connected();
        env.push_elsewhere(&[("main.tex", Some("changed there\n"))]);
        fs::remove_file(env.root().join("main.tex")).unwrap();
        assert_eq!(env.now().state, SyncState::Conflict);
        assert!(!env.root().join("main.tex").exists());
        let both = env.sync.conflict_read(P, "main.tex").unwrap();
        assert_eq!(both.ours, None);
        assert_eq!(both.theirs.as_deref(), Some("changed there\n"));
        let status = env
            .sync
            .conflict_resolve(P, &[resolution("main.tex", choice, None)])
            .unwrap();
        assert_eq!(status.state, SyncState::Idle, "{status:?}");
        assert_eq!(env.root().join("main.tex").exists(), survives);
        assert_eq!(env.remote_file("main.tex").is_some(), survives);
    }
}

#[test]
fn a_push_rejected_by_a_race_is_merged_and_retried() {
    let env = Env::connected();
    let bare = env.bare_path();
    let mut raced = false;
    env.sync.before_push(move || {
        if !raced {
            raced = true;
            push_to(&bare, &[("race.tex", Some("r\n"))]);
        }
    });
    env.write("main.tex", "mine\n");
    let status = env.now();
    assert_eq!(status.state, SyncState::Idle, "{status:?}");
    assert_eq!(env.read("race.tex"), "r\n");
    assert_eq!(env.remote_file("main.tex").unwrap(), b"mine\n");
    assert_eq!(parents(&env), 2);
}

#[test]
fn a_remote_that_never_stops_moving_is_retried_later() {
    let env = Env::connected();
    let bare = env.bare_path();
    let pushes = Arc::new(Mutex::new(0));
    let count = pushes.clone();
    env.sync.before_push(move || {
        let mut n = lock(&count);
        *n += 1;
        push_to(&bare, &[(&format!("race{n}.tex"), Some("r\n"))]);
    });
    env.write("main.tex", "mine\n");
    let status = env.now();
    assert!(
        matches!(status.state, SyncState::Offline | SyncState::Syncing),
        "{status:?}"
    );
    assert!(*lock(&pushes) >= 4);
}

#[test]
fn a_failed_snapshot_stops_the_merge() {
    let env = Env::connected();
    *lock(&env.recorder.on_snapshot) = Some(Box::new(|| Err("disk full".into())));
    env.push_elsewhere(&[("main.tex", Some("theirs\n"))]);
    let status = env.now();
    assert_eq!(status.state, SyncState::Error);
    assert!(status.message.unwrap().contains("disk full"));
    assert_eq!(env.read("main.tex"), "one\ntwo\nthree\n");
}

#[test]
fn a_save_during_the_merge_is_not_overwritten() {
    let env = Env::connected();
    let file = env.root().join("main.tex");
    let mut raced = false;
    *lock(&env.recorder.on_snapshot) = Some(Box::new(move || {
        if !raced {
            raced = true;
            fs::write(&file, "one\ntwo\nsaved meanwhile\n").unwrap();
        }
        Ok(())
    }));
    env.push_elsewhere(&[("main.tex", Some("ONE\ntwo\nthree\n"))]);
    let status = env.now();
    assert_eq!(status.state, SyncState::Idle, "{status:?}");
    assert_eq!(env.read("main.tex"), "ONE\ntwo\nsaved meanwhile\n");
}

#[test]
fn an_ignored_file_in_the_way_is_kept() {
    let env = Env::connected();
    env.write("notes.log", "private notes");
    env.push_elsewhere(&[("notes.log", Some("theirs"))]);
    let status = env.now();
    assert_eq!(status.state, SyncState::Error, "{status:?}");
    assert!(status.message.unwrap().contains("notes.log"));
    assert_eq!(env.read("notes.log"), "private notes");
}

#[test]
fn remote_paths_cannot_write_into_git_or_through_links() {
    assert!(crate::repo::safe_path(".git/config").is_err());
    assert!(crate::repo::safe_path("a/.GIT./x").is_err());
    assert!(crate::repo::safe_path("../x").is_err());
    assert!(crate::repo::safe_path("/x").is_err());
    #[cfg(unix)]
    {
        let env = Env::connected();
        fs::create_dir(env.path("outside")).unwrap();
        std::os::unix::fs::symlink(env.path("outside"), env.root().join("dir")).unwrap();
        env.push_elsewhere(&[("dir/owned.tex", Some("x"))]);
        assert_ne!(env.now().state, SyncState::Idle);
        assert!(!env.path("outside/owned.tex").exists());
    }
}
