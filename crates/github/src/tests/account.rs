use serde_json::json;

use super::*;
use crate::token::scrub;

#[test]
fn token_sign_in_and_out() {
    let env = Env::new(Transport::File);
    assert_eq!(env.sync.auth_status().account, None);
    let auth = env.sync.set_token(&format!("  {TOKEN}\n")).unwrap();
    let account = auth.account.unwrap();
    assert_eq!(
        (account.login.as_str(), account.persistent),
        ("alice", true)
    );
    assert!(auth.device_flow_available);
    env.sync.sign_out().unwrap();
    assert_eq!(env.sync.auth_status().account, None);
    assert!(lock(&env.store.token).is_none());
}

#[test]
fn without_a_credential_store_the_token_lasts_for_the_session() {
    let mut env = Env::new(Transport::File);
    env.store.broken.store(true, Ordering::SeqCst);
    let account = env.sync.set_token(TOKEN).unwrap().account.unwrap();
    assert!(!account.persistent);
    for entry in walk(&env.path("state")) {
        assert!(!String::from_utf8_lossy(&fs::read(entry).unwrap()).contains(TOKEN));
    }
    env.restart();
    assert_eq!(env.sync.auth_status().account, None);
}

pub fn walk(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        if entry.file_type().unwrap().is_dir() {
            files.extend(walk(&entry.path()));
        } else {
            files.push(entry.path());
        }
    }
    files
}

#[test]
fn bad_tokens_are_refused_and_never_echoed() {
    let env = Env::new(Transport::File);
    for bad in ["", "two words", "line\nbreak"] {
        assert_eq!(
            env.sync.set_token(bad).unwrap_err().code,
            ErrorCode::InvalidInput
        );
    }
    let wrong = "ghp_wrongSECRET999";
    let error = env.sync.set_token(wrong).unwrap_err();
    let shown = format!("{error:?} {}", serde_json::to_string(&error).unwrap());
    assert!(!shown.contains("wrongSECRET"), "{shown}");
    assert!(lock(&env.store.token).is_none());
    let token = Token::new(TOKEN).unwrap();
    assert_eq!(format!("{token:?}"), "Token(<redacted>)");
    assert_eq!(
        scrub(
            "at https://user:pw@example.com/x with github_pat_11AA_bb.",
            None
        ),
        "at https://example.com/x with <redacted>."
    );
}

#[test]
fn device_flow_handles_slow_down_and_success() {
    let env = Env::new(Transport::File);
    lock(&env.server.behaviour).polls.extend([
        json!({"error": "slow_down"}),
        json!({"access_token": TOKEN}),
    ]);
    let code = env.sync.device_start().unwrap();
    assert_eq!(
        (code.user_code.as_str(), code.interval_secs),
        ("ABCD-1234", 1)
    );
    assert_eq!(env.sync.device_poll().unwrap().state, PollState::Pending);
    let asked = || {
        env.server
            .requests()
            .iter()
            .filter(|r| r.path == "/login/oauth/access_token")
            .count()
    };
    // Within the interval nothing is sent.
    assert_eq!(env.sync.device_poll().unwrap().state, PollState::Pending);
    assert_eq!(asked(), 1);
    // After the old interval, but not the slowed one.
    std::thread::sleep(Duration::from_millis(80));
    assert_eq!(env.sync.device_poll().unwrap().state, PollState::Pending);
    assert_eq!(asked(), 1);
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(env.sync.device_poll().unwrap().state, PollState::Authorized);
    assert!(env.sync.auth_status().account.is_some());
    assert!(env.sync.device_poll().is_err());

    let sent: Vec<serde_json::Value> = env
        .server
        .requests()
        .iter()
        .filter(|r| r.path.starts_with("/login/"))
        .map(|r| serde_json::from_slice(&r.body).unwrap())
        .collect();
    assert_eq!(sent[0], json!({"client_id": "client", "scope": "repo"}));
    assert_eq!(sent[1]["device_code"], "dev");
    assert_eq!(
        sent[1]["grant_type"],
        "urn:ietf:params:oauth:grant-type:device_code"
    );
}

#[test]
fn the_client_id_can_be_overridden_or_disabled_at_build_time() {
    use crate::sync::client_id;
    assert_eq!(client_id(None).as_deref(), Some("Ov23litDRavwXJ8hEAxM"));
    assert_eq!(client_id(Some("other")).as_deref(), Some("other"));
    assert_eq!(client_id(Some("")), None);
}

#[test]
fn device_flow_denied_and_expired() {
    let env = Env::new(Transport::File);
    lock(&env.server.behaviour)
        .polls
        .push_back(json!({"error": "access_denied"}));
    env.sync.device_start().unwrap();
    assert_eq!(env.sync.device_poll().unwrap().state, PollState::Denied);

    lock(&env.server.behaviour)
        .polls
        .push_back(json!({"error": "expired_token"}));
    env.sync.device_start().unwrap();
    assert_eq!(env.sync.device_poll().unwrap().state, PollState::Expired);

    lock(&env.server.behaviour).expires_in = 1;
    env.sync.device_start().unwrap();
    std::thread::sleep(Duration::from_millis(60));
    assert_eq!(env.sync.device_poll().unwrap().state, PollState::Expired);
}

#[test]
fn dispatch_follows_the_contract() {
    let env = Env::new(Transport::File);
    let call = |name, args| env.sync.dispatch(name, args);
    assert!(call("projectOpen", json!({})).is_none());
    assert_eq!(
        call("githubAuthStatus", json!({})).unwrap().unwrap(),
        json!({"account": null, "deviceFlowAvailable": true})
    );
    let auth = call("githubSetToken", json!({"token": TOKEN}))
        .unwrap()
        .unwrap();
    assert_eq!(auth["account"]["login"], "alice");
    assert!(auth["account"]["avatarUrl"].is_null());
    let status = call("syncStatus", json!({"projectId": P}))
        .unwrap()
        .unwrap();
    assert_eq!(status["state"], "disconnected");
    assert!(status["lastSyncedAt"].is_null() && status["repoUrl"].is_null());
    assert_eq!(
        call("syncGetConfig", json!({"projectId": P}))
            .unwrap()
            .unwrap(),
        json!({"auto": true, "quietSecs": 20, "maxWaitSecs": 120})
    );
    let error = call("syncStatus", json!({"projectId": "nope"}))
        .unwrap()
        .unwrap_err();
    assert_eq!(serde_json::to_value(&error).unwrap()["code"], "notFound");
    let error = call("githubSetToken", json!({"token": 7}))
        .unwrap()
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::InvalidInput);
    assert_eq!(
        call("syncNotifySaved", json!({"projectId": P, "manual": true}))
            .unwrap()
            .unwrap(),
        json!(null)
    );
    assert_eq!(
        call("gitLog", json!({"projectId": P, "limit": 5}))
            .unwrap()
            .unwrap(),
        json!([])
    );
    assert_eq!(
        call("githubSignOut", json!({})).unwrap().unwrap(),
        json!(null)
    );
}
