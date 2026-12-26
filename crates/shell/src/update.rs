//! Whether a newer release exists. The check only looks: it downloads and runs
//! nothing. Its one request goes to GitHub without a token and carries nothing
//! about the user; the reply is untrusted text.

use std::time::Duration;

use semver::Version;
use serde_json::Value;
use ureq::tls::{RootCerts, TlsConfig};

const API: &str = "https://api.github.com";
const PATH: &str = "/repos/litcius/latex/releases?per_page=20";
/// Addresses are built from these and a validated version, never taken from a reply.
const PAGE: &str = "https://github.com/Litcius/Latex/releases/tag/";
#[cfg(feature = "tauri")]
const FILES: &str = "https://github.com/Litcius/Latex/releases/download/";
const TIMEOUT: Duration = Duration::from_secs(10);
const MAX_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Clone, Copy, Debug)]
pub enum AppKind {
    Tex,
    DataAnalysis,
}

impl AppKind {
    /// How this application's installer files begin, in lower case. GitHub
    /// turns the spaces of a file name into dots.
    pub(crate) fn products(self) -> [&'static str; 2] {
        match self {
            AppKind::Tex => ["litcius.tex", "litcius-tex"],
            AppKind::DataAnalysis => ["litcius.data.analysis", "litcius-data-analysis"],
        }
    }

    /// The file a release carries for the updater, attached after all others.
    pub(crate) fn manifest(self) -> &'static str {
        match self {
            AppKind::Tex => "latest-tex.json",
            AppKind::DataAnalysis => "latest-data-analysis.json",
        }
    }
}

#[derive(Debug, PartialEq, serde::Serialize)]
pub struct Update {
    pub version: String,
    /// `YYYY-MM-DD`, or empty.
    pub date: String,
    pub url: String,
}

/// Why nothing is known; the window explains it for a check the user asked for.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Failure {
    /// This build or computer does not check.
    Off,
    Offline,
    /// GitHub answered, but not with the list.
    Service,
    Reply,
}

impl Failure {
    pub fn reason(self) -> &'static str {
        match self {
            Failure::Off => "off",
            Failure::Offline => "offline",
            Failure::Service => "service",
            Failure::Reply => "reply",
        }
    }

    pub fn message(self) -> &'static str {
        match self {
            Failure::Off => "update checks are off",
            Failure::Offline => "GitHub could not be reached",
            Failure::Service => "GitHub did not give the list of releases",
            Failure::Reply => "the list of releases could not be read",
        }
    }
}

#[derive(Clone)]
pub struct Checker {
    agent: ureq::Agent,
    base: String,
    pub(crate) app: AppKind,
    pub(crate) current: Version,
    /// Only the installing half asks.
    #[cfg_attr(not(feature = "tauri"), allow(dead_code))]
    local: bool,
}

impl Checker {
    /// What a released desktop application uses. `None` in a debug build and
    /// with `LITCIUS_NO_UPDATE_CHECK` set, so that tests never reach GitHub.
    pub fn for_desktop(app: AppKind, version: &str) -> Option<Self> {
        if cfg!(debug_assertions) || std::env::var_os("LITCIUS_NO_UPDATE_CHECK").is_some() {
            return None;
        }
        Self::new(API.into(), app, version, false)
    }

    /// A fake on this computer: `http://127.0.0.1:PORT` only.
    pub fn local(base: &str, app: AppKind, version: &str) -> Option<Self> {
        base.strip_prefix("http://127.0.0.1:")?
            .parse::<u16>()
            .ok()?;
        Self::new(base.into(), app, version, true)
    }

    fn new(base: String, app: AppKind, version: &str, local: bool) -> Option<Self> {
        let tls = TlsConfig::builder()
            .root_certs(RootCerts::PlatformVerifier)
            .build();
        let mut config = ureq::Agent::config_builder()
            .user_agent("litcius-update-check")
            .tls_config(tls)
            .https_only(!local)
            .http_status_as_error(false)
            .max_redirects(0)
            .timeout_global(Some(TIMEOUT));
        if local {
            config = config.proxy(None);
        }
        Some(Self {
            agent: config.build().into(),
            base,
            app,
            current: Version::parse(version).ok()?,
            local,
        })
    }

    /// Where the files of release `version` are, ending in `/`.
    #[cfg(feature = "tauri")]
    pub(crate) fn files(&self, version: &Version) -> String {
        match self.local {
            true => format!("{}/download/v{version}/", self.base),
            false => format!("{FILES}v{version}/"),
        }
    }

    #[cfg(feature = "tauri")]
    pub(crate) fn is_local(&self) -> bool {
        self.local
    }

    /// The newest release for this application and computer, if newer than this one.
    pub fn check(&self) -> Result<Option<Update>, Failure> {
        let mut response = self
            .agent
            .get(format!("{}{PATH}", self.base))
            .header("accept", "application/vnd.github+json")
            .call()
            .map_err(|_| Failure::Offline)?;
        if response.status().as_u16() != 200 {
            return Err(Failure::Service);
        }
        let body = response
            .body_mut()
            .with_config()
            .limit(MAX_BYTES)
            .read_to_vec()
            .map_err(|_| Failure::Reply)?;
        newest(&body, self.app, &self.current, system())
    }
}

/// How the installers for this system end, in lower case.
fn system() -> &'static [&'static str] {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => &["_x64-setup.exe"],
        ("windows", "aarch64") => &["_arm64-setup.exe"],
        ("linux", "x86_64") => &["_amd64.deb", "_amd64.appimage"],
        ("linux", "aarch64") => &["_arm64.deb", "_aarch64.appimage"],
        ("macos", "x86_64") => &["_x64.dmg", "_universal.dmg"],
        ("macos", "aarch64") => &["_aarch64.dmg", "_universal.dmg"],
        _ => &[],
    }
}

/// Whether the release has an installer for this computer and the updater's file.
fn complete(release: &Value, app: AppKind, version: &str, endings: &[&str]) -> bool {
    let Some(assets) = release["assets"].as_array() else {
        return false;
    };
    let names: Vec<String> = assets
        .iter()
        .filter(|asset| asset["state"] == "uploaded")
        .filter_map(|asset| Some(asset["name"].as_str()?.to_ascii_lowercase()))
        .collect();
    let version = version.to_ascii_lowercase();
    names.iter().any(|name| name == app.manifest())
        && app.products().iter().any(|product| {
            endings
                .iter()
                .any(|end| names.contains(&format!("{product}_{version}{end}")))
        })
}

fn date(value: &Value) -> String {
    let day = value.as_str().and_then(|s| s.get(..10)).unwrap_or("");
    let shaped = day.len() == 10
        && day.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        });
    if shaped {
        day.into()
    } else {
        String::new()
    }
}

fn newest(
    body: &[u8],
    app: AppKind,
    current: &Version,
    endings: &[&str],
) -> Result<Option<Update>, Failure> {
    let releases: Vec<Value> = serde_json::from_slice(body).map_err(|_| Failure::Reply)?;
    let mut best: Option<(Version, &Value, &str)> = None;
    for release in &releases {
        let Some(tag) = release["tag_name"].as_str().filter(|t| t.len() <= 64) else {
            continue;
        };
        let text = tag.strip_prefix('v').unwrap_or(tag);
        // Only what semantic versioning allows, so the tag is safe in an address.
        let Ok(version) = Version::parse(text) else {
            continue;
        };
        let early = !version.pre.is_empty() || release["prerelease"] == true;
        if release["draft"] != false
            || (early && current.pre.is_empty())
            || version.cmp_precedence(current).is_le()
            || best
                .as_ref()
                .is_some_and(|(b, ..)| version.cmp_precedence(b).is_le())
            || !complete(release, app, text, endings)
        {
            continue;
        }
        best = Some((version, release, tag));
    }
    Ok(best.map(|(version, release, tag)| Update {
        version: version.to_string(),
        date: date(&release["published_at"]),
        url: format!("{PAGE}{tag}"),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::{Read, Write};

    const WIN: &[&str] = &["_x64-setup.exe"];

    fn release(tag: &str, files: &[&str]) -> Value {
        let assets: Vec<Value> = files
            .iter()
            .map(|name| json!({ "name": name, "state": "uploaded" }))
            .collect();
        json!({ "tag_name": tag, "draft": false, "prerelease": tag.contains('-'),
                "published_at": "2026-12-23T10:34:33Z", "html_url": "https://evil.example/",
                "assets": assets })
    }

    fn tex(version: &str) -> Value {
        release(
            &format!("v{version}"),
            &[
                &format!("Litcius.TeX_{version}_x64-setup.exe"),
                "latest-tex.json",
            ],
        )
    }

    fn pick(releases: &[Value], current: &str) -> Option<String> {
        let body = serde_json::to_vec(releases).unwrap();
        let current = Version::parse(current).unwrap();
        newest(&body, AppKind::Tex, &current, WIN)
            .unwrap()
            .map(|u| u.version)
    }

    #[test]
    fn the_highest_newer_version_is_chosen() {
        let list = [
            tex("0.2.0"),
            tex("0.10.0"),
            tex("0.3.0"),
            tex("0.11.0-beta.1"),
        ];
        // A stable version is offered only stable ones.
        assert_eq!(pick(&list, "0.2.0").as_deref(), Some("0.10.0"));
        assert_eq!(
            pick(&list, "0.2.0-beta.1").as_deref(),
            Some("0.11.0-beta.1")
        );
        assert_eq!(pick(&list, "0.10.0"), None);
        assert_eq!(pick(&[tex("1.0.0-beta.2")], "1.0.0-beta.10"), None, "older");
    }

    #[test]
    fn a_release_without_this_applications_files_is_not_offered() {
        let other = release(
            "v0.4.0",
            &[
                "litcius-data-analysis_0.4.0_amd64.deb",
                "Litcius.TeX_0.4.0_aarch64.dmg",
                "latest-tex.json",
            ],
        );
        let mut half = tex("0.5.0");
        half["assets"][0]["state"] = "starter".into();
        let unlisted = release("v0.6.0", &["Litcius.TeX_0.6.0_x64-setup.exe"]);
        let list = [other, half, unlisted, tex("0.3.0")];
        assert_eq!(pick(&list, "0.2.0").as_deref(), Some("0.3.0"));
    }

    #[test]
    fn hostile_entries_are_skipped_and_the_address_is_built_here() {
        let mut draft = tex("9.0.0");
        draft["draft"] = true.into();
        let list = [
            draft,
            release("v1/../../evil", &[]),
            release("nightly", &[]),
            json!({ "tag_name": 7 }),
            json!(null),
            tex("0.3.0"),
        ];
        let body = serde_json::to_vec(&list).unwrap();
        let found = newest(&body, AppKind::Tex, &Version::new(0, 2, 0), WIN).unwrap();
        assert_eq!(
            found,
            Some(Update {
                version: "0.3.0".into(),
                date: "2026-12-23".into(),
                url: "https://github.com/Litcius/Latex/releases/tag/v0.3.0".into(),
            })
        );
        for body in [&b"<html>"[..], b"{\"message\":\"rate limit\"}"] {
            assert_eq!(
                newest(body, AppKind::Tex, &Version::new(0, 2, 0), WIN),
                Err(Failure::Reply)
            );
        }
    }

    /// Answers one request with `reply`.
    fn serve(reply: Vec<u8>) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0; 4096];
            let n = stream.read(&mut request).unwrap();
            let request = String::from_utf8_lossy(&request[..n]).to_ascii_lowercase();
            assert!(!request.contains("authorization"));
            let _ = stream.write_all(&reply);
        });
        base
    }

    fn ask(reply: Vec<u8>) -> Result<Option<Update>, Failure> {
        Checker::local(&serve(reply), AppKind::Tex, "0.1.0")
            .unwrap()
            .check()
    }

    #[test]
    fn oversized_redirected_and_refused_replies_fail() {
        let mut big = b"HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n[".to_vec();
        big.resize(MAX_BYTES as usize + 100, b' ');
        big.push(b']');
        assert_eq!(ask(big), Err(Failure::Reply));
        for status in ["302 Found", "403 Forbidden"] {
            let reply = format!(
                "HTTP/1.1 {status}\r\nlocation: https://evil.example/\r\ncontent-length: 0\r\n\r\n"
            );
            assert_eq!(ask(reply.into_bytes()), Err(Failure::Service));
        }
        let empty = b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n[]".to_vec();
        assert_eq!(ask(empty), Ok(None));
    }

    #[test]
    fn only_loopback_stands_in_for_github() {
        for base in [
            "https://example.org",
            "http://127.0.0.1:1@example.org",
            "http://127.0.0.1:x",
        ] {
            assert!(
                Checker::local(base, AppKind::Tex, "0.1.0").is_none(),
                "{base}"
            );
        }
    }
}
