//! A fake doi.org with a few fixed entries.
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

pub struct MockDoi {
    pub online: AtomicBool,
}

const ENTRIES: [(&str, &str); 3] = [
    (
        "10.5555/12345678",
        "@article{Carberry_2008, title={Toward a Unified Theory of High-Energy Metaphysics}, \
volume={5}, DOI={10.5555/12345678}, number={11}, journal={Journal of Psychoceramics}, \
author={Carberry, Josiah}, year={2008}, pages={1--3}}",
    ),
    (
        "10.5555/book",
        "@book{Lovelace_1843, title={Notes on the Analytical Engine}, DOI={10.5555/book}, \
publisher={Example Press}, author={Lovelace, Ada}, year={1843}}",
    ),
    (
        "10.5555/malformed",
        "@article{broken, title={An entry that never closes",
    ),
];

async fn record(State(mock): State<Arc<MockDoi>>, Path(doi): Path<String>) -> Response {
    if !mock.online.load(Ordering::SeqCst) {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    match ENTRIES.iter().find(|(known, _)| *known == doi) {
        Some((_, bibtex)) => bibtex.to_string().into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Returns the switch and the base URL.
pub async fn start() -> std::io::Result<(Arc<MockDoi>, String)> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await?;
    let url = format!("http://127.0.0.1:{}", listener.local_addr()?.port());
    let mock = Arc::new(MockDoi {
        online: AtomicBool::new(true),
    });
    let app = Router::new()
        .route("/{doi}", get(record))
        .with_state(mock.clone());
    tokio::spawn(async move { axum::serve(listener, app).await });
    Ok((mock, url))
}
