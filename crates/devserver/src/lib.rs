//! Loopback HTTP transport for the core. Development and end-to-end tests only.
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use litcius_core::{Code, Core, CoreError, CoreEvent, CoreOptions};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::convert::Infallible;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::broadcast;
use tokio_stream::{wrappers::BroadcastStream, StreamExt};

pub const TOKEN_HEADER: &str = "x-litcius-token";

pub struct Config {
    pub token: String,
    /// The only cross-origin page allowed to call the server.
    pub origin: Option<String>,
    pub static_dir: Option<PathBuf>,
    pub port: u16,
}

struct Server {
    core: Core,
    events: broadcast::Sender<(&'static str, String)>,
    token: String,
    /// Allowed `Origin` values: the configured one and the server itself.
    origins: Vec<String>,
}

fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

fn failure(status: StatusCode, error: CoreError) -> Response {
    (status, Json(error)).into_response()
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
    let result = tokio::task::spawn_blocking(move || server.core.dispatch(&name, args)).await;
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
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", config.port)).await?;
    let port = listener.local_addr()?.port();
    let (events_tx, _) = broadcast::channel(4096);
    let sender = events_tx.clone();
    let sink = move |event: CoreEvent| {
        let _ = sender.send((event.name(), event.payload().to_string()));
    };
    let mut origins = vec![
        format!("http://127.0.0.1:{port}"),
        format!("http://localhost:{port}"),
    ];
    origins.extend(config.origin);
    let server = Arc::new(Server {
        core: Core::new(options, Arc::new(sink)),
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
            server.core.shutdown();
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
