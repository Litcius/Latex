//! A local stand-in for GitHub: the REST and device-flow endpoints, plus Git
//! smart HTTP through `git http-backend` with Basic authentication.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use crate::lock;

pub const TOKEN: &str = "ghp_testtoken0123456789abcdefABCDEF";

#[derive(Debug, Clone)]
pub struct Request {
    pub method: String,
    pub path: String,
    pub authorization: Option<String>,
    pub body: Vec<u8>,
}

#[derive(Default)]
pub struct Behaviour {
    pub requests: Vec<Request>,
    /// Replies of the token endpoint, in order.
    pub polls: VecDeque<Value>,
    /// Report success without creating the bare repository.
    pub create_missing: bool,
    /// Create the repository but answer with a server error.
    pub lose_create_reply: bool,
    /// What `GET /repos/...` says about the creation time.
    pub created_at: String,
    /// Redirect every request to this base URL.
    pub redirect_to: Option<String>,
    pub expires_in: u64,
}

pub struct Server {
    pub url: String,
    pub behaviour: Arc<Mutex<Behaviour>>,
}

fn base64(input: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in input.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, b)| n | u32::from(*b) << (16 - 8 * i));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(T[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

impl Server {
    pub fn start(remotes: PathBuf) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let behaviour = Arc::new(Mutex::new(Behaviour {
            expires_in: 900,
            created_at: "2999-01-01T00:00:00Z".into(),
            ..Behaviour::default()
        }));
        let (shared, base) = (behaviour.clone(), url.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let (shared, base, remotes) = (shared.clone(), base.clone(), remotes.clone());
                std::thread::spawn(move || handle(stream, &shared, &base, &remotes));
            }
        });
        Self { url, behaviour }
    }

    pub fn requests(&self) -> Vec<Request> {
        lock(&self.behaviour).requests.clone()
    }
}

fn respond(stream: &mut TcpStream, status: &str, headers: &str, body: &[u8]) {
    let head = format!(
        "HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body);
}

fn send(stream: &mut TcpStream, status: &str, value: &Value) {
    let body = value.to_string();
    respond(
        stream,
        status,
        "Content-Type: application/json\r\n",
        body.as_bytes(),
    );
}

fn handle(mut stream: TcpStream, behaviour: &Mutex<Behaviour>, base: &str, remotes: &Path) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut line = String::new();
    if reader.read_line(&mut line).unwrap_or(0) == 0 {
        return;
    }
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_owned();
    let path = parts.next().unwrap_or("").to_owned();
    let mut headers = Vec::new();
    loop {
        let mut header = String::new();
        if reader.read_line(&mut header).unwrap_or(0) == 0 || header == "\r\n" {
            break;
        }
        if let Some((k, v)) = header.split_once(':') {
            headers.push((k.to_ascii_lowercase(), v.trim().to_owned()));
        }
    }
    let header = |name: &str| {
        headers
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.clone())
    };
    let mut body = Vec::new();
    if header("transfer-encoding").is_some_and(|v| v.contains("chunked")) {
        loop {
            let mut size = String::new();
            reader.read_line(&mut size).unwrap();
            let n = usize::from_str_radix(size.trim(), 16).unwrap_or(0);
            let mut chunk = vec![0; n + 2];
            reader.read_exact(&mut chunk).unwrap();
            if n == 0 {
                break;
            }
            body.extend_from_slice(&chunk[..n]);
        }
    } else if let Some(n) = header("content-length").and_then(|v| v.parse::<usize>().ok()) {
        body = vec![0; n];
        reader.read_exact(&mut body).unwrap();
    }
    let authorization = header("authorization");
    let (redirect, create_missing, expires_in, lose, created_at) = {
        let mut b = lock(behaviour);
        b.requests.push(Request {
            method: method.clone(),
            path: path.clone(),
            authorization: authorization.clone(),
            body: body.clone(),
        });
        (
            b.redirect_to.clone(),
            b.create_missing,
            b.expires_in,
            std::mem::take(&mut b.lose_create_reply),
            b.created_at.clone(),
        )
    };
    if let Some(other) = redirect {
        let location = format!("Location: {other}{path}\r\n");
        return respond(&mut stream, "302 Found", &location, b"");
    }
    let bearer = authorization.as_deref() == Some(&format!("Bearer {TOKEN}"));
    let (route, query) = path.split_once('?').unwrap_or((&path, ""));
    match (method.as_str(), route) {
        ("GET", "/user") if bearer => send(
            &mut stream,
            "200 OK",
            &json!({"login": "alice", "id": 42, "avatar_url": null}),
        ),
        // Echoes the header, as a hostile or careless server might.
        ("GET", "/user") => send(
            &mut stream,
            "401 Unauthorized",
            &json!({"message": "Bad credentials", "got": authorization}),
        ),
        ("POST", "/user/repos") if bearer => {
            let wanted: Value = serde_json::from_slice(&body).unwrap();
            let name = wanted["name"].as_str().unwrap().to_owned();
            let dir = remotes.join("alice").join(format!("{name}.git"));
            if dir.exists() {
                return send(
                    &mut stream,
                    "422 Unprocessable Entity",
                    &json!({"errors": [{"message": "name already exists on this account"}]}),
                );
            }
            if !create_missing {
                super::init_bare(&dir);
            }
            if lose {
                return send(&mut stream, "502 Bad Gateway", &json!({}));
            }
            send(
                &mut stream,
                "201 Created",
                &json!({"name": name, "owner": {"login": "alice"}}),
            );
        }
        ("GET", _) if bearer && route.starts_with("/repos/alice/") => send(
            &mut stream,
            "200 OK",
            &json!({"name": &route[13..], "owner": {"login": "alice"},
                "private": true, "created_at": created_at}),
        ),
        ("POST", "/login/device/code") => send(
            &mut stream,
            "200 OK",
            &json!({"device_code": "dev", "user_code": "ABCD-1234",
                "verification_uri": format!("{base}/login/device"),
                "expires_in": expires_in, "interval": 1}),
        ),
        ("POST", "/login/oauth/access_token") => {
            let next = lock(behaviour).polls.pop_front();
            let next = next.unwrap_or_else(|| json!({"error": "authorization_pending"}));
            send(&mut stream, "200 OK", &next);
        }
        _ if route.starts_with("/git/") => {
            let expected = format!(
                "Basic {}",
                base64(format!("x-access-token:{TOKEN}").as_bytes())
            );
            if authorization.as_deref() != Some(&expected) {
                return respond(
                    &mut stream,
                    "401 Unauthorized",
                    "WWW-Authenticate: Basic realm=\"test\"\r\n",
                    b"",
                );
            }
            let env = [
                ("REQUEST_METHOD", method.clone()),
                ("PATH_INFO", route[4..].to_owned()),
                ("QUERY_STRING", query.to_owned()),
                ("CONTENT_TYPE", header("content-type").unwrap_or_default()),
                ("CONTENT_LENGTH", body.len().to_string()),
                (
                    "HTTP_CONTENT_ENCODING",
                    header("content-encoding").unwrap_or_default(),
                ),
            ];
            backend(&mut stream, remotes, &env, &body);
        }
        _ => send(
            &mut stream,
            "404 Not Found",
            &json!({"message": "Not Found"}),
        ),
    }
}

fn backend(stream: &mut TcpStream, remotes: &Path, env: &[(&str, String)], body: &[u8]) {
    let mut child = Command::new("git")
        .arg("http-backend")
        .env("GIT_PROJECT_ROOT", remotes)
        .env("GIT_HTTP_EXPORT_ALL", "1")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("HOME", remotes)
        .env("REMOTE_USER", "alice")
        .envs(env.iter().map(|(k, v)| (*k, v)))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(body).unwrap();
    let output = child.wait_with_output().unwrap().stdout;
    let split = output.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8_lossy(&output[..split]);
    let mut status = "200 OK".to_owned();
    let mut headers = String::new();
    for line in head.lines() {
        match line.strip_prefix("Status: ") {
            Some(s) => status = s.to_owned(),
            None => {
                headers.push_str(line);
                headers.push_str("\r\n");
            }
        }
    }
    respond(stream, &status, &headers, &output[split + 4..]);
}
