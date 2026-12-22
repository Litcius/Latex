//! The few GitHub HTTP endpoints Litcius needs.

use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use ureq::tls::{RootCerts, TlsConfig};

use crate::error::{ErrorCode, Result, SyncError};
use crate::token::{scrub, Token};

/// Service addresses. Only tests can replace the GitHub ones.
#[derive(Debug, Clone)]
pub(crate) struct Endpoints {
    pub api: String,
    pub web: String,
    pub git: String,
}

impl Endpoints {
    pub fn github() -> Self {
        Self {
            api: "https://api.github.com".into(),
            web: "https://github.com".into(),
            git: "https://github.com".into(),
        }
    }

    /// The only URL ever pushed to or fetched from. Built from validated parts,
    /// never read from the project.
    pub fn repo_url(&self, owner: &str, name: &str) -> Result<String> {
        if !valid_part(owner) || !valid_part(name) {
            return Err(SyncError::invalid("Invalid repository name"));
        }
        Ok(format!("{}/{owner}/{name}.git", self.git))
    }

    /// Whether credentials may be sent to `url`.
    pub fn may_authenticate(&self, url: &str, expected: &str) -> bool {
        url == expected
            && url
                .strip_prefix(&self.git)
                .is_some_and(|rest| rest.starts_with('/'))
    }
}

fn valid_part(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && s != "."
        && s != ".."
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

/// Turns a project name into a repository name GitHub accepts.
pub fn sanitize_repo_name(name: &str) -> Option<String> {
    let mut out = String::new();
    for c in name.chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '_' | '.') {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    out.truncate(100);
    let mut out = out.trim_matches(['-', '.']);
    while let Some(stem) = out.strip_suffix(".git") {
        out = stem.trim_matches(['-', '.']);
    }
    (!out.is_empty()).then(|| out.to_owned())
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct User {
    pub login: String,
    pub id: u64,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct CreatedRepo {
    pub name: String,
    pub owner: Owner,
}

#[derive(Debug, Deserialize)]
pub(crate) struct ExistingRepo {
    pub name: String,
    pub owner: Owner,
    pub private: bool,
    pub created_at: String,
}

/// A creation that failed: whether GitHub may have created it anyway.
pub(crate) struct CreateFailed {
    pub error: SyncError,
    pub unknown: bool,
}

#[derive(Debug, Deserialize)]
pub(crate) struct Owner {
    pub login: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct DeviceStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: Option<u64>,
}

pub(crate) enum DevicePoll {
    Pending,
    SlowDown,
    Expired,
    Denied,
    Authorized(Token),
}

pub(crate) struct Api {
    agent: ureq::Agent,
    pub endpoints: Endpoints,
}

impl Api {
    pub fn new(endpoints: Endpoints) -> Self {
        let https_only = endpoints.api.starts_with("https://");
        let config = ureq::Agent::config_builder()
            // A redirect could carry credentials to another host.
            .max_redirects(0)
            .max_redirects_will_error(false)
            .http_status_as_error(false)
            .https_only(https_only)
            .timeout_global(Some(Duration::from_secs(30)))
            .user_agent("LitciusTeX")
            .tls_config(
                TlsConfig::builder()
                    .root_certs(RootCerts::PlatformVerifier)
                    .build(),
            )
            .build();
        Self {
            agent: config.into(),
            endpoints,
        }
    }

    /// One more attempt when the connection dropped, typically a kept-alive
    /// one the server had closed. Only for requests that are safe to repeat:
    /// never for creating a repository.
    fn again_if_dropped(
        send: impl Fn() -> std::result::Result<ureq::http::Response<ureq::Body>, ureq::Error>,
    ) -> std::result::Result<ureq::http::Response<ureq::Body>, ureq::Error> {
        match send() {
            Err(ureq::Error::Io(_)) => send(),
            other => other,
        }
    }

    fn read<T: DeserializeOwned>(
        response: std::result::Result<ureq::http::Response<ureq::Body>, ureq::Error>,
        token: Option<&Token>,
    ) -> Result<T> {
        let mut response = response.map_err(|e| {
            SyncError::io("Could not reach GitHub").with_detail(scrub(&e.to_string(), token))
        })?;
        let status = response.status().as_u16();
        if !(200..300).contains(&status) {
            let body: Value = response.body_mut().read_json().unwrap_or(Value::Null);
            let detail = scrub(&format!("HTTP {status}: {body}"), token);
            let error = match status {
                401 => SyncError::auth_required("GitHub rejected the token"),
                403 | 429 => SyncError::io("GitHub refused the request (permission or rate limit)"),
                404 => SyncError::not_found("Not found on GitHub"),
                422 if body.to_string().contains("already exists") => SyncError::new(
                    ErrorCode::Exists,
                    "A repository with that name already exists. Choose another name",
                ),
                422 => SyncError::invalid("GitHub rejected the request"),
                _ => SyncError::io("GitHub request failed"),
            };
            // The sign-in reason must survive for the UI.
            return Err(match error.detail {
                Some(_) => error,
                None => error.with_detail(detail),
            });
        }
        response.body_mut().read_json().map_err(|e| {
            SyncError::io("Unexpected reply from GitHub").with_detail(scrub(&e.to_string(), token))
        })
    }

    pub fn user(&self, token: &Token) -> Result<User> {
        let response = Self::again_if_dropped(|| {
            self.agent
                .get(format!("{}/user", self.endpoints.api))
                .header("Authorization", format!("Bearer {}", token.expose()))
                .header("Accept", "application/vnd.github+json")
                .call()
        });
        let user: User = Self::read(response, Some(token))?;
        if !valid_part(&user.login) {
            return Err(SyncError::io("Unexpected reply from GitHub"));
        }
        Ok(user)
    }

    pub fn create_repo(
        &self,
        token: &Token,
        name: &str,
        private: bool,
    ) -> std::result::Result<CreatedRepo, CreateFailed> {
        let response = self
            .agent
            .post(format!("{}/user/repos", self.endpoints.api))
            .header("Authorization", format!("Bearer {}", token.expose()))
            .header("Accept", "application/vnd.github+json")
            .header("Content-Type", "application/json")
            .send(json!({ "name": name, "private": private, "auto_init": false }).to_string());
        // Only a 4xx answer proves that nothing was created.
        let refused = response
            .as_ref()
            .is_ok_and(|r| r.status().is_client_error());
        Self::read(response, Some(token)).map_err(|error| CreateFailed {
            error,
            unknown: !refused,
        })
    }

    pub fn repo(&self, token: &Token, owner: &str, name: &str) -> Result<ExistingRepo> {
        if !valid_part(owner) || !valid_part(name) {
            return Err(SyncError::invalid("Invalid repository name"));
        }
        let response = Self::again_if_dropped(|| {
            self.agent
                .get(format!("{}/repos/{owner}/{name}", self.endpoints.api))
                .header("Authorization", format!("Bearer {}", token.expose()))
                .header("Accept", "application/vnd.github+json")
                .call()
        });
        Self::read(response, Some(token))
    }

    pub fn device_start(&self, client_id: &str) -> Result<DeviceStart> {
        let response = Self::again_if_dropped(|| {
            self.agent
                .post(format!("{}/login/device/code", self.endpoints.web))
                .header("Accept", "application/json")
                .header("Content-Type", "application/json")
                .send(json!({ "client_id": client_id, "scope": "repo" }).to_string())
        });
        Self::read(response, None)
    }

    pub fn device_poll(&self, client_id: &str, device_code: &str) -> Result<DevicePoll> {
        let response = self
            .agent
            .post(format!("{}/login/oauth/access_token", self.endpoints.web))
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .send(
                json!({
                    "client_id": client_id,
                    "device_code": device_code,
                    "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
                })
                .to_string(),
            );
        let body: Value = Self::read(response, None)?;
        if let Some(token) = body["access_token"].as_str() {
            return Ok(DevicePoll::Authorized(Token::new(token)?));
        }
        match body["error"].as_str() {
            Some("authorization_pending") => Ok(DevicePoll::Pending),
            Some("slow_down") => Ok(DevicePoll::SlowDown),
            Some("expired_token") => Ok(DevicePoll::Expired),
            Some("access_denied") => Ok(DevicePoll::Denied),
            other => Err(SyncError::io("GitHub sign-in failed")
                .with_detail(scrub(other.unwrap_or("no error code"), None))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read as _, Write as _};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    /// Closes the first connection unanswered and answers the later ones.
    fn flaky(body: &'static str) -> (Api, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let count = Arc::new(AtomicUsize::new(0));
        let seen = count.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut head = [0; 4096];
                let _ = stream.read(&mut head);
                if seen.fetch_add(1, Ordering::SeqCst) == 0 {
                    continue;
                }
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        let endpoints = Endpoints {
            api: url.clone(),
            web: url.clone(),
            git: url,
        };
        (Api::new(endpoints), count)
    }

    #[test]
    fn a_dropped_connection_is_retried_once() {
        let (api, count) = flaky(r#"{"login":"someone","id":1}"#);
        let token = Token::new("ghp_test").unwrap();
        assert_eq!(api.user(&token).unwrap().login, "someone");
        assert_eq!(count.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn creating_a_repository_is_never_repeated() {
        let (api, count) = flaky("{}");
        let token = Token::new("ghp_test").unwrap();
        let failed = api.create_repo(&token, "paper", true).err().unwrap();
        assert!(failed.unknown);
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }
}
