//! A stand-in for Zotero on a free loopback port, for tests and the development
//! server. It follows the documented answers as understood; it is not Zotero.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

pub struct State {
    /// `ready`, `off` (connections are dropped) or `denied`.
    pub mode: String,
    pub better_bibtex: bool,
    /// `(library, itemKey, title, family name, year, DOI, citation key)`.
    pub items: Vec<[String; 7]>,
}

pub struct FakeZotero {
    pub url: String,
    pub state: Arc<Mutex<State>>,
}

fn item(fields: [&str; 7]) -> [String; 7] {
    fields.map(String::from)
}

pub fn start() -> std::io::Result<FakeZotero> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let url = format!("http://127.0.0.1:{}", listener.local_addr()?.port());
    let state = Arc::new(Mutex::new(State {
        mode: "ready".into(),
        better_bibtex: true,
        items: vec![
            item([
                "user",
                "AAAA1111",
                "Lift of a thin aerofoil",
                "Kim",
                "2019",
                "10.5555/lift",
                "kim2019lift",
            ]),
            item(["user", "BBBB2222", "항력 계수 측정", "이", "2021", "", ""]),
            item([
                "group:42",
                "CCCC3333",
                "Boundary layers",
                "Lovelace",
                "1843",
                "10.5555/book",
                "",
            ]),
        ],
    }));
    let shared = state.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let _ = answer(stream, &shared);
        }
    });
    Ok(FakeZotero { url, state })
}

fn entry(i: &[String; 7]) -> String {
    let [_, key, title, family, year, doi, _] = i;
    format!(
        "@article{{{}_{year},\n  title = {{{title}}},\n  author = {{{family}, A.}},\n  year = {{{year}}},\n  doi = {{{doi}}},\n  file = {{/home/someone/Zotero/{key}.pdf}}\n}}\n",
        family.to_lowercase()
    )
}

fn as_json(i: &[String; 7]) -> Value {
    let [_, key, title, family, year, doi, citation] = i;
    let extra = if citation.is_empty() {
        String::new()
    } else {
        format!("Citation Key: {citation}")
    };
    json!({
        "key": key,
        "data": { "itemType": "journalArticle", "title": title, "DOI": doi, "extra": extra },
        "meta": { "creatorSummary": family, "parsedDate": format!("{year}-01-01") },
        "bibtex": entry(i),
        "biblatex": entry(i),
    })
}

fn answer(mut stream: TcpStream, state: &Mutex<State>) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut first = String::new();
    reader.read_line(&mut first)?;
    let mut length = 0;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? <= 2 {
            break;
        }
        if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            length = v.trim().parse().unwrap_or(0);
        }
    }
    let mut body = vec![0; length.min(1 << 16)];
    reader.read_exact(&mut body)?;
    let state = state.lock().unwrap_or_else(|e| e.into_inner());
    if state.mode == "off" {
        return Ok(());
    }
    let target = first.split(' ').nth(1).unwrap_or("/");
    let url = url::Url::parse(&format!("http://fake{target}"))
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    let query = |name: &str| {
        url.query_pairs()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
    };
    let path = url.path();
    let library = match path.strip_prefix("/api/groups/") {
        Some(rest) => format!("group:{}", rest.split('/').next().unwrap_or_default()),
        None => "user".into(),
    };
    let (status, reply) = if state.mode == "denied" {
        ("403 Forbidden", "Local API is not enabled".to_string())
    } else if path == "/better-bibtex/cayw" && state.better_bibtex {
        ("200 OK", "ready".into())
    } else if path == "/better-bibtex/json-rpc" && state.better_bibtex {
        (
            "200 OK",
            json!({ "jsonrpc": "2.0", "result": {}, "id": 1 }).to_string(),
        )
    } else if path == "/api/users/0/groups" {
        (
            "200 OK",
            json!([{ "id": 42, "data": { "name": "Lab group" } }]).to_string(),
        )
    } else if path.starts_with("/api/") && path.contains("/items") {
        let q = query("q").unwrap_or_default().to_lowercase();
        let keys = query("itemKey");
        let found: Vec<Value> = state
            .items
            .iter()
            .filter(|i| i[0] == library)
            .filter(|i| {
                keys.as_ref()
                    .is_none_or(|k| k.split(',').any(|k| k == i[1]))
            })
            .filter(|i| {
                format!("{} {} {}", i[2], i[3], i[4])
                    .to_lowercase()
                    .contains(&q)
            })
            .map(as_json)
            .collect();
        ("200 OK", Value::from(found).to_string())
    } else {
        ("404 Not Found", "No endpoint found".into())
    };
    write!(
        stream,
        "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}",
        reply.len()
    )
}
