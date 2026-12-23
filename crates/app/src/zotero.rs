//! Reading from the Zotero application on this computer, through its local API
//! (and Better BibTeX where installed). Only `127.0.0.1:23119` is contacted,
//! nothing is written to Zotero, and every answer is treated as untrusted text.
//! The contract is `docs/architecture/zotero.md`.

use std::collections::BTreeMap;
use std::time::Duration;

use litcius_core::{Code, CoreError};
use serde::Deserialize;
use serde_json::{json, Value};
use url::Url;

pub(crate) const OPERATIONS: [&str; 3] = ["zoteroStatus", "zoteroSearch", "zoteroItems"];

const SERVICE: &str = "http://127.0.0.1:23119";
const MAX_BYTES: u64 = 8 << 20;
const MAX_ENTRY: usize = 64 << 10;
const MAX_FIELD: usize = 500;
const MAX_GROUPS: usize = 20;
const MAX_ITEMS: usize = 200;
const PAGE: usize = 50;
const TIMEOUT: Duration = Duration::from_secs(10);

type Result<T> = std::result::Result<T, CoreError>;

pub(crate) struct Zotero {
    agent: ureq::Agent,
    service: String,
}

impl Default for Zotero {
    fn default() -> Self {
        Self::new(SERVICE.into())
    }
}

enum Failure {
    NotRunning,
    NotAllowed,
    Unsupported,
    Other(String),
}

impl Failure {
    fn state(&self) -> &'static str {
        match self {
            Failure::NotRunning => "notRunning",
            Failure::NotAllowed => "notAllowed",
            Failure::Unsupported => "unsupported",
            Failure::Other(_) => "error",
        }
    }

    fn message(&self) -> String {
        match self {
            Failure::NotRunning => "Zotero is not running. Start Zotero and try again.".into(),
            Failure::NotAllowed => "Zotero does not allow access. In Zotero, open Settings, \
                Advanced, and turn on \"Allow other applications on this computer to \
                communicate with Zotero\"."
                .into(),
            Failure::Unsupported => {
                "This Zotero has no local API. Update to Zotero 7 or later.".into()
            }
            Failure::Other(what) => format!("Zotero could not be read: {what}"),
        }
    }
}

impl From<Failure> for CoreError {
    fn from(f: Failure) -> CoreError {
        CoreError::new(Code::Io, f.message()).with_detail(json!({ "reason": f.state() }))
    }
}

struct Reply {
    total: Option<usize>,
    body: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Search {
    #[serde(default)]
    query: String,
    library: Option<String>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Wanted {
    library: String,
    item_key: String,
}

#[derive(Deserialize)]
struct Items {
    items: Vec<Wanted>,
    format: String,
}

fn args<T: serde::de::DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value)
        .map_err(|e| CoreError::invalid_input(format!("invalid arguments: {e}")))
}

fn item_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 16 && key.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// The API path of a library: `user` or `group:<number>`.
fn prefix(library: &str) -> Option<String> {
    match library.strip_prefix("group:") {
        None => (library == "user").then(|| "/api/users/0".into()),
        Some(id) => (!id.is_empty() && id.len() <= 12 && id.bytes().all(|b| b.is_ascii_digit()))
            .then(|| format!("/api/groups/{id}")),
    }
}

/// Text for display: one line, bounded.
fn plain(value: &Value) -> String {
    let text = value.as_str().unwrap_or_default();
    text.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(MAX_FIELD)
        .collect()
}

fn citation_key(data: &Value) -> Option<String> {
    let usable = |k: &str| {
        !k.is_empty()
            && k.len() <= 200
            && !k
                .chars()
                .any(|c| c.is_whitespace() || c.is_control() || "{}(),=\"#%'\\~".contains(c))
    };
    let native = data["citationKey"].as_str().filter(|k| usable(k));
    // Better BibTeX keeps a fixed key in "Extra".
    let pinned = data["extra"].as_str().and_then(|extra| {
        extra.lines().find_map(|l| {
            let (name, key) = l.split_once(':')?;
            (name.trim().eq_ignore_ascii_case("citation key") && usable(key.trim()))
                .then(|| key.trim())
        })
    });
    native.or(pinned).map(Into::into)
}

impl Zotero {
    fn new(service: String) -> Self {
        let config = ureq::Agent::config_builder()
            .user_agent("litcius-tex")
            .http_status_as_error(false)
            .max_redirects(0)
            .proxy(None)
            .timeout_global(Some(TIMEOUT));
        Self {
            agent: config.build().into(),
            service,
        }
    }

    /// `http://127.0.0.1:PORT` only, for tests and the development server.
    #[cfg(feature = "test-endpoints")]
    pub(crate) fn local(service: &str) -> Result<Self> {
        service
            .strip_prefix("http://127.0.0.1:")
            .filter(|port| port.parse::<u16>().is_ok())
            .ok_or_else(|| CoreError::invalid_input("Only local test servers are allowed"))?;
        Ok(Self::new(service.to_owned()))
    }

    fn url(&self, path: &str, query: &[(&str, &str)]) -> std::result::Result<Url, Failure> {
        let mut url = Url::parse(&format!("{}{path}", self.service))
            .map_err(|e| Failure::Other(e.to_string()))?;
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        Ok(url)
    }

    fn read(
        response: std::result::Result<ureq::http::Response<ureq::Body>, ureq::Error>,
    ) -> std::result::Result<Reply, Failure> {
        let mut response = response.map_err(|e| match e {
            ureq::Error::Io(_)
            | ureq::Error::Timeout(_)
            | ureq::Error::ConnectionFailed
            | ureq::Error::HostNotFound => Failure::NotRunning,
            other => Failure::Other(other.to_string()),
        })?;
        match response.status().as_u16() {
            200 => {}
            401 | 403 => return Err(Failure::NotAllowed),
            404 => return Err(Failure::Unsupported),
            status => return Err(Failure::Other(format!("it replied {status}"))),
        }
        let total = response
            .headers()
            .get("total-results")
            .and_then(|v| v.to_str().ok()?.parse().ok());
        let body = response
            .body_mut()
            .with_config()
            .limit(MAX_BYTES)
            .read_to_string()
            .map_err(|_| Failure::Other("the reply is too large or not text".into()))?;
        Ok(Reply { total, body })
    }

    fn get(&self, path: &str, query: &[(&str, &str)]) -> std::result::Result<Reply, Failure> {
        let url = self.url(path, query)?;
        Self::read(
            self.agent
                .get(url.as_str())
                .header("zotero-api-version", "3")
                .header("zotero-allowed-request", "1")
                .call(),
        )
    }

    fn list(
        &self,
        path: &str,
        query: &[(&str, &str)],
    ) -> std::result::Result<(Vec<Value>, Option<usize>), Failure> {
        let reply = self.get(path, query)?;
        let list = serde_json::from_str(&reply.body)
            .map_err(|_| Failure::Other("the reply is not a list".into()))?;
        Ok((list, reply.total))
    }

    fn better_bibtex(&self) -> bool {
        self.get("/better-bibtex/cayw", &[("probe", "true")])
            .is_ok_and(|r| r.body.trim() == "ready")
    }

    fn status(&self) -> Value {
        match self.get("/api/users/0/items", &[("limit", "1")]) {
            Ok(_) => json!({
                "state": "ready", "betterBibtex": self.better_bibtex(), "message": "",
            }),
            Err(f) => json!({
                "state": f.state(), "betterBibtex": false, "message": f.message(),
            }),
        }
    }

    /// `(library, name)` of My Library and the groups.
    fn libraries(&self) -> std::result::Result<Vec<(String, String)>, Failure> {
        let mut out = vec![("user".to_string(), "My Library".to_string())];
        let (groups, _) = self.list("/api/users/0/groups", &[])?;
        for group in groups.iter().take(MAX_GROUPS) {
            if let Some(id) = group["id"].as_u64() {
                out.push((format!("group:{id}"), plain(&group["data"]["name"])));
            }
        }
        Ok(out)
    }

    fn search(&self, a: Search) -> Result<Value> {
        let limit = a.limit.unwrap_or(25).clamp(1, 100);
        let query: String = a.query.trim().chars().take(MAX_FIELD).collect();
        let mut libraries = self.libraries()?;
        if let Some(only) = &a.library {
            libraries.retain(|l| l.0 == *only);
        }
        let (mut items, mut truncated) = (Vec::new(), false);
        let size = limit.to_string();
        for (library, name) in libraries {
            let Some(prefix) = prefix(&library) else {
                continue;
            };
            let mut params = vec![
                ("limit", size.as_str()),
                ("itemType", "-attachment"),
                ("sort", "dateModified"),
                ("direction", "desc"),
            ];
            if !query.is_empty() {
                params.push(("q", &query));
            }
            let (found, total) = self.list(&format!("{prefix}/items/top"), &params)?;
            truncated |= total.is_some_and(|t| t > found.len());
            for item in found {
                let data = &item["data"];
                let kind = plain(&data["itemType"]);
                let key = item["key"].as_str().unwrap_or_default();
                if ["note", "attachment", "annotation"].contains(&kind.as_str()) || !item_key(key) {
                    continue;
                }
                let year = plain(&item["meta"]["parsedDate"]);
                items.push(json!({
                    "library": library, "libraryName": name, "itemKey": key,
                    "title": plain(&data["title"]),
                    "creators": plain(&item["meta"]["creatorSummary"]),
                    "year": year.get(..4).unwrap_or_default(), "type": kind,
                    "citationKey": citation_key(data),
                }));
            }
        }
        truncated |= items.len() > limit;
        items.truncate(limit);
        Ok(json!({ "items": items, "truncated": truncated }))
    }

    /// Better BibTeX's keys for items of My Library; none if it does not answer.
    fn better_keys(&self, keys: &[&str]) -> BTreeMap<String, String> {
        let request =
            json!({ "jsonrpc": "2.0", "method": "item.citationkey", "params": [keys], "id": 1 });
        let Ok(url) = self.url("/better-bibtex/json-rpc", &[]) else {
            return BTreeMap::new();
        };
        let reply = Self::read(
            self.agent
                .post(url.as_str())
                .header("content-type", "application/json")
                .header("zotero-allowed-request", "1")
                .send(request.to_string()),
        );
        let Ok(value) = reply.and_then(|r| {
            serde_json::from_str::<Value>(&r.body).map_err(|e| Failure::Other(e.to_string()))
        }) else {
            return BTreeMap::new();
        };
        value["result"]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(item, key)| {
                Some((item.clone(), citation_key(&json!({ "citationKey": key }))?))
            })
            .collect()
    }

    fn items(&self, a: Items) -> Result<Value> {
        if !["bibtex", "biblatex"].contains(&a.format.as_str()) {
            return Err(CoreError::invalid_input("format is bibtex or biblatex"));
        }
        if a.items.len() > MAX_ITEMS {
            return Err(CoreError::invalid_input("too many items at once"));
        }
        let mut libraries: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
        for wanted in &a.items {
            if prefix(&wanted.library).is_none() || !item_key(&wanted.item_key) {
                return Err(CoreError::invalid_input("that is not a Zotero item"));
            }
            libraries
                .entry(&wanted.library)
                .or_default()
                .push(&wanted.item_key);
        }
        let include = format!("data,{}", a.format);
        let mut found: BTreeMap<(String, String), Value> = BTreeMap::new();
        for (library, keys) in libraries {
            let path = format!("{}/items", prefix(library).unwrap_or_default());
            for chunk in keys.chunks(PAGE) {
                let joined = chunk.join(",");
                let size = PAGE.to_string();
                let params = [
                    ("itemKey", joined.as_str()),
                    ("include", include.as_str()),
                    ("limit", size.as_str()),
                ];
                let (list, _) = self.list(&path, &params)?;
                let better = if library == "user" {
                    self.better_keys(chunk)
                } else {
                    BTreeMap::new()
                };
                for item in list {
                    let key = item["key"].as_str().unwrap_or_default();
                    let entry = item[&a.format].as_str().unwrap_or_default().trim();
                    if !chunk.contains(&key) || entry.is_empty() || entry.len() > MAX_ENTRY {
                        continue;
                    }
                    let data = &item["data"];
                    found.insert(
                        (library.to_string(), key.to_string()),
                        json!({
                            "library": library, "itemKey": key,
                            "citationKey": citation_key(data).or_else(|| better.get(key).cloned()),
                            "bibtex": entry, "doi": plain(&data["DOI"]),
                            "format": a.format,
                        }),
                    );
                }
            }
        }
        let (mut items, mut missing) = (Vec::new(), Vec::new());
        for wanted in &a.items {
            match found.get(&(wanted.library.clone(), wanted.item_key.clone())) {
                Some(item) => items.push(item.clone()),
                None => {
                    missing.push(json!({ "library": wanted.library, "itemKey": wanted.item_key }))
                }
            }
        }
        Ok(json!({ "items": items, "missing": missing }))
    }

    pub(crate) fn dispatch(&self, name: &str, value: Value) -> Result<Value> {
        match name {
            "zoteroStatus" => Ok(self.status()),
            "zoteroSearch" => self.search(args(value)?),
            "zoteroItems" => self.items(args(value)?),
            _ => Err(CoreError::not_found(format!("unknown operation {name:?}"))),
        }
    }
}
