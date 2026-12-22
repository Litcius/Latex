//! A fake GitHub for end-to-end tests: the device flow, the few REST calls and
//! local bare repositories. Controlled through `mockGithub*` operations.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use axum::body::Bytes;
use axum::extract::{Path as UrlPath, Request, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use git2::{Repository, RepositoryInitOptions};
use litcius_core::{CoreError, Result};
use serde::Deserialize;
use serde_json::{json, Value};

/// Accepted by the fake, and handed out by its device flow.
pub const MOCK_TOKEN: &str = "ghp_mock_token_for_tests";
const LOGIN: &str = "mock-user";

struct Repo {
    private: bool,
    created_at: String,
}

struct MockState {
    online: bool,
    device: String,
    repos: BTreeMap<String, Repo>,
}

pub struct Mock {
    dir: PathBuf,
    url: String,
    state: Mutex<MockState>,
}

fn git_error(e: git2::Error) -> CoreError {
    CoreError::invalid_input(e.message().to_string())
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

impl Mock {
    fn state(&self) -> MutexGuard<'_, MockState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn remotes(&self, online: bool) -> PathBuf {
        self.dir
            .join(if online { "remotes" } else { "remotes-offline" })
    }

    fn bare(&self, name: &str) -> Result<Repository> {
        if !valid_name(name) {
            return Err(CoreError::invalid_input("invalid repository name"));
        }
        let online = self.state().online;
        let path = self.remotes(online).join(LOGIN).join(format!("{name}.git"));
        Repository::open_bare(path)
            .map_err(|_| CoreError::not_found(format!("there is no repository {name}")))
    }

    /// The `mockGithub*` operations of the development server.
    pub fn control(&self, name: &str, args: Value) -> Result<Value> {
        let parse = |e: serde_json::Error| CoreError::invalid_input(e.to_string());
        match name {
            "mockGithubSetOnline" => {
                #[derive(Deserialize)]
                struct A {
                    online: bool,
                }
                let a: A = serde_json::from_value(args).map_err(parse)?;
                let mut state = self.state();
                if state.online != a.online {
                    std::fs::rename(self.remotes(state.online), self.remotes(a.online))?;
                    state.online = a.online;
                }
                Ok(Value::Null)
            }
            "mockGithubDevice" => {
                #[derive(Deserialize)]
                struct A {
                    outcome: String,
                }
                let a: A = serde_json::from_value(args).map_err(parse)?;
                self.state().device = a.outcome;
                Ok(Value::Null)
            }
            "mockGithubPush" => {
                let a: Push = serde_json::from_value(args).map_err(parse)?;
                self.push(&a)
            }
            "mockGithubRead" => {
                #[derive(Deserialize)]
                struct A {
                    repo: String,
                }
                let a: A = serde_json::from_value(args).map_err(parse)?;
                self.read(&a.repo)
            }
            _ => Err(CoreError::not_found(format!("unknown operation {name:?}"))),
        }
    }

    fn push(&self, push: &Push) -> Result<Value> {
        let repo = self.bare(&push.repo)?;
        let branch = branch_of(&repo)?;
        let parent = repo
            .find_commit(repo.refname_to_id(&branch).map_err(git_error)?)
            .map_err(git_error)?;
        let mut index = git2::Index::new().map_err(git_error)?;
        index
            .read_tree(&parent.tree().map_err(git_error)?)
            .map_err(git_error)?;
        for file in &push.files {
            litcius_core::paths::check_relative(&file.path)?;
            match &file.text {
                Some(text) => {
                    let entry = git2::IndexEntry {
                        ctime: git2::IndexTime::new(0, 0),
                        mtime: git2::IndexTime::new(0, 0),
                        dev: 0,
                        ino: 0,
                        mode: 0o100_644,
                        uid: 0,
                        gid: 0,
                        file_size: 0,
                        id: repo.blob(text.as_bytes()).map_err(git_error)?,
                        flags: 0,
                        flags_extended: 0,
                        path: file.path.clone().into_bytes(),
                    };
                    index.add(&entry).map_err(git_error)?;
                }
                None => index
                    .remove_path(Path::new(&file.path))
                    .map_err(git_error)?,
            }
        }
        let tree = index.write_tree_to(&repo).map_err(git_error)?;
        let tree = repo.find_tree(tree).map_err(git_error)?;
        let who = git2::Signature::now("Another device", "other@example.org").map_err(git_error)?;
        let message = push.message.as_deref().unwrap_or("From another device");
        let id = repo
            .commit(Some(&branch), &who, &who, message, &tree, &[&parent])
            .map_err(git_error)?;
        Ok(json!({ "commit": id.to_string() }))
    }

    fn read(&self, name: &str) -> Result<Value> {
        let repo = self.bare(name)?;
        let private = self.state().repos.get(name).map(|r| r.private);
        let mut commits = Vec::new();
        let mut files = serde_json::Map::new();
        if let Ok(head) = branch_of(&repo).and_then(|b| repo.refname_to_id(&b).map_err(git_error)) {
            let mut walk = repo.revwalk().map_err(git_error)?;
            walk.push(head).map_err(git_error)?;
            for id in walk {
                let commit = repo
                    .find_commit(id.map_err(git_error)?)
                    .map_err(git_error)?;
                commits.push(String::from_utf8_lossy(commit.message_bytes()).into_owned());
            }
            let tree = repo
                .find_commit(head)
                .and_then(|c| c.tree())
                .map_err(git_error)?;
            tree.walk(git2::TreeWalkMode::PreOrder, |dir, entry| {
                if let Ok(blob) = repo.find_blob(entry.id()) {
                    let path = format!("{dir}{}", String::from_utf8_lossy(entry.name_bytes()));
                    let text = std::str::from_utf8(blob.content()).ok();
                    files.insert(path, json!(text));
                }
                git2::TreeWalkResult::Ok
            })
            .map_err(git_error)?;
        }
        Ok(json!({ "private": private, "commits": commits, "files": files }))
    }
}

#[derive(Deserialize)]
struct Push {
    repo: String,
    files: Vec<PushFile>,
    message: Option<String>,
}

#[derive(Deserialize)]
struct PushFile {
    path: String,
    text: Option<String>,
}

/// `main`, or whatever single branch the project pushed.
fn branch_of(repo: &Repository) -> Result<String> {
    if repo.refname_to_id("refs/heads/main").is_ok() {
        return Ok("refs/heads/main".into());
    }
    let mut branches = repo.references_glob("refs/heads/*").map_err(git_error)?;
    let first = branches
        .next()
        .ok_or_else(|| CoreError::not_found("nothing has been pushed yet"))?
        .map_err(git_error)?;
    Ok(first.name().map_err(git_error)?.to_string())
}

fn signed_in(headers: &HeaderMap) -> bool {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v == format!("Bearer {MOCK_TOKEN}"))
}

fn unauthorized() -> Response {
    let body = Json(json!({ "message": "Bad credentials" }));
    (StatusCode::UNAUTHORIZED, body).into_response()
}

fn description(name: &str, repo: &Repo) -> Json<Value> {
    Json(json!({ "name": name, "owner": { "login": LOGIN },
        "private": repo.private, "created_at": repo.created_at }))
}

async fn user(headers: HeaderMap) -> Response {
    if !signed_in(&headers) {
        return unauthorized();
    }
    Json(json!({ "login": LOGIN, "id": 1000, "avatar_url": null })).into_response()
}

async fn create(State(mock): State<Arc<Mock>>, headers: HeaderMap, body: Bytes) -> Response {
    if !signed_in(&headers) {
        return unauthorized();
    }
    let wanted: Value = serde_json::from_slice(&body).unwrap_or_default();
    let name = wanted["name"].as_str().unwrap_or_default().to_string();
    if !valid_name(&name) {
        return StatusCode::UNPROCESSABLE_ENTITY.into_response();
    }
    let mut state = mock.state();
    let path = mock.remotes(true).join(LOGIN).join(format!("{name}.git"));
    if path.exists() {
        let errors = json!({ "errors": [{ "message": "name already exists on this account" }] });
        return (StatusCode::UNPROCESSABLE_ENTITY, Json(errors)).into_response();
    }
    let mut options = RepositoryInitOptions::new();
    options.bare(true).external_template(false);
    let made = options
        .initial_head("main")
        .and_then(|o| Repository::init_opts(&path, o));
    if made.is_err() {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let repo = Repo {
        private: wanted["private"].as_bool().unwrap_or(true),
        created_at: litcius_core::fsops::now_rfc3339(),
    };
    let reply = (StatusCode::CREATED, description(&name, &repo)).into_response();
    state.repos.insert(name, repo);
    reply
}

async fn existing(
    State(mock): State<Arc<Mock>>,
    headers: HeaderMap,
    UrlPath((_, name)): UrlPath<(String, String)>,
) -> Response {
    if !signed_in(&headers) {
        return unauthorized();
    }
    match mock.state().repos.get(&name) {
        Some(repo) => description(&name, repo).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn device_code(State(mock): State<Arc<Mock>>) -> Json<Value> {
    Json(
        json!({ "device_code": "mock-device", "user_code": "MOCK-1234",
        "verification_uri": format!("{}/login/device", mock.url),
        "expires_in": 900, "interval": 1 }),
    )
}

async fn access_token(State(mock): State<Arc<Mock>>) -> Json<Value> {
    Json(match mock.state().device.as_str() {
        "authorized" => json!({ "access_token": MOCK_TOKEN, "token_type": "bearer" }),
        "denied" => json!({ "error": "access_denied" }),
        "expired" => json!({ "error": "expired_token" }),
        _ => json!({ "error": "authorization_pending" }),
    })
}

async fn network(State(mock): State<Arc<Mock>>, request: Request, next: Next) -> Response {
    // Read the whole body first. Answering with some of it still in flight
    // makes the server close the socket on it, and Windows then resets the
    // connection before the client has read the reply.
    let (parts, body) = request.into_parts();
    let Ok(body) = axum::body::to_bytes(body, 1 << 20).await else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let request = Request::from_parts(parts, axum::body::Body::from(body));
    if !mock.state().online {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    next.run(request).await
}

/// Starts the fake with empty data. Returns it with its API and Git base URLs.
pub async fn start(dir: &Path) -> std::io::Result<(Arc<Mock>, String, String)> {
    std::fs::create_dir_all(dir.join("remotes").join(LOGIN))?;
    let dir = dunce::canonicalize(dir)?;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await?;
    let url = format!("http://127.0.0.1:{}", listener.local_addr()?.port());
    let remotes = dir.join("remotes").to_string_lossy().replace('\\', "/");
    let git = format!("file:///{}", remotes.trim_start_matches('/'));
    let mock = Arc::new(Mock {
        dir,
        url: url.clone(),
        state: Mutex::new(MockState {
            online: true,
            device: "authorized".into(),
            repos: BTreeMap::new(),
        }),
    });
    let app = Router::new()
        .route("/user", get(user))
        .route("/user/repos", post(create))
        .route("/repos/{owner}/{name}", get(existing))
        .route("/login/device/code", post(device_code))
        .route("/login/oauth/access_token", post(access_token))
        .route("/login/device", get(|| async { "Mock GitHub device page" }))
        .layer(middleware::from_fn_with_state(mock.clone(), network))
        .with_state(mock.clone());
    tokio::spawn(async move { axum::serve(listener, app).await });
    Ok((mock, url, git))
}
