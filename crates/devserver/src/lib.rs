//! Loopback HTTP transport for the core. Development and end-to-end tests only.
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use litcius_app::{App, AppOptions, KeyringStore, TokenStore};
use litcius_core::{Code, CoreError, CoreOptions};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::convert::Infallible;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::broadcast;
use tokio_stream::{wrappers::BroadcastStream, StreamExt};

mod mock;
mod mock_doi;

pub use mock::MOCK_TOKEN;

/// Which GitHub the server talks to.
#[derive(Default)]
pub struct Github {
    /// Keep the token in memory instead of the OS credential store.
    pub memory_tokens: bool,
    pub target: Target,
    /// Answer DOI lookups from a few fixed entries instead of doi.org.
    pub mock_doi: bool,
    /// Answer `zotero*` from a fake Zotero instead of the one on this computer.
    pub mock_zotero: bool,
    /// A fake release list on loopback. Without it update checks are off.
    pub update_api: Option<String>,
}

#[derive(Default)]
pub enum Target {
    #[default]
    Real,
    /// A fake on this computer: API base and Git base URL.
    Local { api: String, git: String },
    /// The built-in fake, with its repositories in the data directory.
    Mock,
}

#[derive(Default)]
struct MemoryTokens(std::sync::Mutex<Option<litcius_app::Token>>);

impl MemoryTokens {
    fn slot(&self) -> std::sync::MutexGuard<'_, Option<litcius_app::Token>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

impl TokenStore for MemoryTokens {
    fn load(&self) -> Result<Option<litcius_app::Token>, String> {
        Ok(self.slot().clone())
    }
    fn save(&self, token: &litcius_app::Token) -> Result<(), String> {
        *self.slot() = Some(token.clone());
        Ok(())
    }
    fn delete(&self) -> Result<(), String> {
        *self.slot() = None;
        Ok(())
    }
}

pub const TOKEN_HEADER: &str = "x-litcius-token";

pub struct Config {
    pub token: String,
    /// The only cross-origin page allowed to call the server.
    pub origin: Option<String>,
    pub static_dir: Option<PathBuf>,
    pub port: u16,
}

struct Server {
    app: App,
    /// The Data Analysis operations, with `--analysis`.
    analysis: Option<litcius_analysis::Analysis>,
    mock: Option<Arc<mock::Mock>>,
    mock_doi: Option<Arc<mock_doi::MockDoi>>,
    mock_zotero: Option<litcius_app::fake_zotero::FakeZotero>,
    events: broadcast::Sender<(&'static str, String)>,
    token: String,
    updates: Option<litcius_shell::Checker>,
    /// Allowed `Origin` values: the configured one and the server itself.
    origins: Vec<String>,
}

fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

fn failure(status: StatusCode, error: CoreError) -> Response {
    (status, Json(error)).into_response()
}

/// The same code, message and detail on the wire.
fn as_core(e: litcius_analysis::Error) -> CoreError {
    use litcius_analysis::Code as From;
    let code = match e.code {
        From::NotFound => Code::NotFound,
        From::Exists => Code::Exists,
        From::Conflict => Code::Conflict,
        From::InvalidPath => Code::InvalidPath,
        From::InvalidInput => Code::InvalidInput,
        From::ToolMissing => Code::ToolMissing,
        From::Cancelled => Code::Cancelled,
        From::Io => Code::Io,
    };
    let error = CoreError::new(code, e.message);
    match e.detail {
        Some(detail) => error.with_detail(detail),
        None => error,
    }
}

/// `mockZoteroSet {mode?, betterBibtex?, title?: {itemKey, title}}`.
fn mock_zotero(
    fake: &litcius_app::fake_zotero::FakeZotero,
    name: &str,
    args: &Value,
) -> Result<Value, CoreError> {
    if name != "mockZoteroSet" {
        return Err(CoreError::not_found(format!("unknown operation {name:?}")));
    }
    let mut state = fake.state.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(mode) = args["mode"].as_str() {
        state.mode = mode.into();
    }
    if let Some(better) = args["betterBibtex"].as_bool() {
        state.better_bibtex = better;
    }
    let (key, title) = (
        args["title"]["itemKey"].as_str(),
        args["title"]["title"].as_str(),
    );
    if let (Some(key), Some(title)) = (key, title) {
        for item in state.items.iter_mut().filter(|i| i[1] == key) {
            item[2] = title.into();
        }
    }
    Ok(Value::Null)
}

fn check_update(checker: Option<&litcius_shell::Checker>) -> Result<Value, CoreError> {
    checker
        .ok_or(litcius_shell::Failure::Off)
        .and_then(litcius_shell::Checker::check)
        .map(|found| json!(found))
        .map_err(|f| {
            CoreError::new(Code::Io, f.message()).with_detail(json!({ "reason": f.reason() }))
        })
}

async fn rpc(
    State(server): State<Arc<Server>>,
    Path(name): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !headers
        .get(TOKEN_HEADER)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|t| same(t, &server.token))
    {
        return failure(
            StatusCode::UNAUTHORIZED,
            CoreError::new(Code::NotTrusted, "missing or wrong token"),
        );
    }
    let args = if body.is_empty() {
        Ok(json!({}))
    } else {
        serde_json::from_slice::<Value>(&body)
    };
    let Ok(args) = args else {
        return failure(
            StatusCode::BAD_REQUEST,
            CoreError::invalid_input("the body is not JSON"),
        );
    };
    let result = tokio::task::spawn_blocking(move || match &server.mock {
        // Controls of the fake GitHub, which the desktop application never has.
        Some(mock) if name.starts_with("mockGithub") => mock.control(&name, args),
        _ if name.starts_with("mockZotero") && server.mock_zotero.is_some() => {
            mock_zotero(server.mock_zotero.as_ref().expect("checked"), &name, &args)
        }
        _ if name == "updateCheck" => check_update(server.updates.as_ref()),
        _ => match &server.mock_doi {
            Some(doi) if name == "mockDoiSetOnline" => match args["online"].as_bool() {
                Some(online) => {
                    doi.online.store(online, Ordering::SeqCst);
                    Ok(Value::Null)
                }
                None => Err(CoreError::invalid_input("online is missing")),
            },
            _ => match &server.analysis {
                Some(analysis) if name.starts_with("analysis") => {
                    analysis.dispatch(&name, args).map_err(as_core)
                }
                _ => server.app.dispatch(&name, args),
            },
        },
    })
    .await;
    match result {
        Ok(Ok(value)) => Json(value).into_response(),
        Ok(Err(e)) => {
            let status = match e.code {
                Code::NotFound => StatusCode::NOT_FOUND,
                Code::Exists | Code::Conflict => StatusCode::CONFLICT,
                Code::NotTrusted => StatusCode::FORBIDDEN,
                Code::Io => StatusCode::INTERNAL_SERVER_ERROR,
                _ => StatusCode::BAD_REQUEST,
            };
            failure(status, e)
        }
        Err(e) => failure(
            StatusCode::INTERNAL_SERVER_ERROR,
            CoreError::new(Code::Io, format!("operation failed: {e}")),
        ),
    }
}

/// `EventSource` cannot send headers, so `?token=` is accepted here as well.
async fn events(
    State(server): State<Arc<Server>>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let token = headers
        .get(TOKEN_HEADER)
        .and_then(|v| v.to_str().ok())
        .or_else(|| query.get("token").map(String::as_str));
    if !token.is_some_and(|t| same(t, &server.token)) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let stream = BroadcastStream::new(server.events.subscribe()).filter_map(|item| {
        let (name, data) = item.ok()?;
        Some(Ok::<_, Infallible>(Event::default().event(name).data(data)))
    });
    Sse::new(stream)
        .keep_alive(KeepAlive::default())
        .into_response()
}

async fn cors(State(server): State<Arc<Server>>, request: Request, next: Next) -> Response {
    let origin = request.headers().get(header::ORIGIN).cloned();
    if let Some(value) = &origin {
        if !value
            .to_str()
            .is_ok_and(|v| server.origins.iter().any(|o| o == v))
        {
            return StatusCode::FORBIDDEN.into_response();
        }
    }
    let mut response = if request.method() == Method::OPTIONS {
        StatusCode::NO_CONTENT.into_response()
    } else {
        next.run(request).await
    };
    if let Some(origin) = origin {
        let headers = response.headers_mut();
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            HeaderValue::from_static("content-type, x-litcius-token"),
        );
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_METHODS,
            HeaderValue::from_static("GET, POST, OPTIONS"),
        );
        headers.insert(header::VARY, HeaderValue::from_static("origin"));
    }
    response
}

/// Binds 127.0.0.1 and returns the listening port with the server future.
pub async fn serve(
    config: Config,
    options: CoreOptions,
) -> std::io::Result<(u16, impl std::future::Future<Output = std::io::Result<()>>)> {
    serve_with(config, options, Github::default()).await
}

/// [`serve`] with a chosen GitHub.
pub async fn serve_with(
    config: Config,
    options: CoreOptions,
    github: Github,
) -> std::io::Result<(u16, impl std::future::Future<Output = std::io::Result<()>>)> {
    serve_all(config, options, github, None).await
}

/// [`serve_with`] that also serves Data Analysis, if given its runtime.
pub async fn serve_all(
    config: Config,
    options: CoreOptions,
    github: Github,
    analysis: Option<litcius_analysis::Runtime>,
) -> std::io::Result<(u16, impl std::future::Future<Output = std::io::Result<()>>)> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", config.port)).await?;
    let port = listener.local_addr()?.port();
    let (events_tx, _) = broadcast::channel(4096);
    let sender = events_tx.clone();
    let sink = move |name: &'static str, payload: Value| {
        let _ = sender.send((name, payload.to_string()));
    };
    let mut origins = vec![
        format!("http://127.0.0.1:{port}"),
        format!("http://localhost:{port}"),
    ];
    origins.extend(config.origin);
    let mut mock = None;
    let endpoints = match github.target {
        Target::Real => None,
        Target::Local { api, git } => Some((api, git)),
        Target::Mock => {
            let (fake, api, git) = mock::start(&options.data_dir.join("mock-github")).await?;
            // Read by the desktop suite, which shares this fake.
            println!("litcius-devserver mock github api={api} git={git}");
            mock = Some(fake);
            Some((api, git))
        }
    };
    // A stored real token is never offered to anything but GitHub.
    let tokens: Box<dyn TokenStore> = if github.memory_tokens || endpoints.is_some() {
        Box::new(MemoryTokens::default())
    } else {
        Box::new(KeyringStore::default())
    };
    let analysis = analysis.map(|runtime| {
        let sender = events_tx.clone();
        let sink = move |name: &'static str, payload: Value| {
            let _ = sender.send((name, payload.to_string()));
        };
        litcius_analysis::Analysis::new(runtime, Arc::new(sink))
            .with_data_dir(options.data_dir.join("analysis"))
    });
    let mut app_options = AppOptions::new(options);
    app_options.tokens = tokens;
    app_options.github = endpoints;
    let mut mock_doi = None;
    if github.mock_doi {
        let (fake, url) = mock_doi::start().await?;
        app_options.doi = Some(url);
        mock_doi = Some(fake);
    }
    let mut mock_zotero = None;
    if github.mock_zotero {
        let fake = litcius_app::fake_zotero::start()?;
        app_options.zotero = Some(fake.url.clone());
        mock_zotero = Some(fake);
    }
    let backend = App::new(app_options, Arc::new(sink))
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e.message))?;
    let kind = match analysis {
        Some(_) => litcius_shell::AppKind::DataAnalysis,
        None => litcius_shell::AppKind::Tex,
    };
    let updates = github
        .update_api
        .and_then(|url| litcius_shell::Checker::local(&url, kind, env!("CARGO_PKG_VERSION")));
    let server = Arc::new(Server {
        updates,
        app: backend,
        analysis,
        mock,
        mock_doi,
        mock_zotero,
        events: events_tx,
        token: config.token,
        origins,
    });
    let mut app = Router::new()
        .route("/rpc/{name}", post(rpc))
        .route("/events", get(events));
    if let Some(dir) = config.static_dir {
        app = app.fallback_service(tower_http::services::ServeDir::new(dir));
    }
    let app = app
        .layer(DefaultBodyLimit::max(384 << 20))
        .layer(middleware::from_fn_with_state(server.clone(), cors))
        .with_state(server.clone());
    let run = async move {
        // Open event streams never end, so exit directly once compilers are dead.
        tokio::spawn(async move {
            stop_signal().await;
            let _ = tokio::task::spawn_blocking(move || {
                if let Some(analysis) = &server.analysis {
                    analysis.shutdown();
                }
                server.app.shutdown(Duration::from_secs(3));
            })
            .await;
            std::process::exit(0);
        });
        axum::serve(listener, app).await
    };
    Ok((port, run))
}

/// Ctrl-C, or SIGTERM as sent by test harnesses.
async fn stop_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        if let Ok(mut term) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                _ = term.recv() => {}
            }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}
