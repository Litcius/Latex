//! The DOI lookup against a fake service on loopback.
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use litcius_app::{App, AppOptions, Token, TokenStore};
use litcius_core::{Code, CoreOptions};
use serde_json::{json, Value};

struct NoTokens;

impl TokenStore for NoTokens {
    fn load(&self) -> Result<Option<Token>, String> {
        Ok(None)
    }
    fn save(&self, _: &Token) -> Result<(), String> {
        Ok(())
    }
    fn delete(&self) -> Result<(), String> {
        Ok(())
    }
}

fn reply(status: &str, headers: &str, body: &str) -> String {
    let length = body.len();
    format!(
        "HTTP/1.1 {status}\r\n{headers}content-length: {length}\r\nconnection: close\r\n\r\n{body}"
    )
}

/// Answers by the last part of the path, and records every request head.
fn fake() -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut head = String::new();
            while reader.read_line(&mut head).unwrap_or(0) > 2 {}
            let path = head.split(' ').nth(1).unwrap_or("").to_owned();
            log.lock().unwrap().push(head);
            let response = match path.rsplit(['/', 'F']).next().unwrap_or("") {
                "good" => reply("200 OK", "", "\n@article{a, title={T}}\n"),
                "moved" => reply("302 Found", "location: /10.1%2Fgood\r\n", ""),
                "loop" => reply("302 Found", "location: /10.1%2Floop\r\n", ""),
                "away" => reply("302 Found", "location: https://example.org/page\r\n", ""),
                "html" => reply("200 OK", "", "<html></html>"),
                "huge" => reply("200 OK", "", &format!("@{}", "x".repeat(1_100_000))),
                "down" => reply("503 Service Unavailable", "", ""),
                "broken" => reply("500 Internal Server Error", "", ""),
                _ => reply("404 Not Found", "", ""),
            };
            let _ = stream.write_all(response.as_bytes());
        }
    });
    (url, seen)
}

fn app(data: &std::path::Path, service: &str) -> App {
    let core = CoreOptions {
        data_dir: data.to_path_buf(),
        ..CoreOptions::default()
    };
    let mut options = AppOptions::new(core);
    options.tokens = Box::new(NoTokens);
    options.doi = Some(service.to_owned());
    App::new(options, Arc::new(|_: &'static str, _: Value| {})).unwrap()
}

#[test]
fn lookup_reports_records_and_failures() {
    let data = tempfile::tempdir().unwrap();
    let (service, seen) = fake();
    let app = app(data.path(), &service);
    let lookup = |doi: &str| app.dispatch("referenceLookupDoi", json!({ "doi": doi }));

    for doi in ["10.1/good", "doi:10.1/moved"] {
        assert_eq!(lookup(doi).unwrap()["bibtex"], "@article{a, title={T}}");
    }
    let first = seen.lock().unwrap()[0].to_ascii_lowercase();
    assert!(first.starts_with("get /10.1%2fgood http/1.1"), "{first}");
    assert!(first.contains("accept: application/x-bibtex"), "{first}");
    assert!(first.contains("user-agent: litcius-tex\r\n"), "{first}");

    for doi in ["10.1/missing", "10.1/away", "10.1/html"] {
        assert_eq!(lookup(doi).unwrap_err().code, Code::NotFound, "{doi}");
    }
    for doi in ["10.1/loop", "10.1/huge", "10.1/broken"] {
        let error = lookup(doi).unwrap_err();
        assert_eq!((error.code, error.detail), (Code::Io, None), "{doi}");
    }
    let down = lookup("10.1/down").unwrap_err();
    assert_eq!(down.detail, Some(json!({ "reason": "offline" })));
    assert_eq!(lookup("nonsense").unwrap_err().code, Code::InvalidInput);
    assert_eq!(
        app.dispatch("referenceLookupDoi", json!({}))
            .unwrap_err()
            .code,
        Code::InvalidInput
    );
}

#[test]
fn an_unreachable_service_is_reported_as_offline() {
    let data = tempfile::tempdir().unwrap();
    // Bound and dropped: nothing listens there.
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let app = app(data.path(), &format!("http://127.0.0.1:{port}"));
    let error = app
        .dispatch("referenceLookupDoi", json!({ "doi": "10.1/x" }))
        .unwrap_err();
    assert_eq!(error.detail, Some(json!({ "reason": "offline" })));
}
