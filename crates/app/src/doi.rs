//! `referenceLookupDoi`: the BibTeX record of a DOI, by content negotiation
//! with doi.org. It sends nothing but the DOI, and only when asked to.

use std::time::{Duration, Instant};

use litcius_core::{Code, CoreError};
use serde_json::json;
use ureq::tls::{RootCerts, TlsConfig};
use url::Url;

const SERVICE: &str = "https://doi.org";
/// Redirects may only lead to these hosts and their subdomains.
const HOSTS: [&str; 3] = ["doi.org", "crossref.org", "datacite.org"];
/// DataCite's content negotiation, this host only.
const EXACT_HOST: &str = "data.crosscite.org";
const MAX_REDIRECTS: usize = 4;
const MAX_BYTES: u64 = 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(15);

/// Accepts `10.x/y`, `doi:10.x/y` and doi.org addresses.
pub(crate) fn normalize(input: &str) -> Result<String, CoreError> {
    let refused = || CoreError::invalid_input("That is not a DOI (for example 10.1000/182)");
    let text = input.trim();
    let lower = text.to_ascii_lowercase();
    let address = ["https://", "http://"]
        .iter()
        .find_map(|p| lower.strip_prefix(p))
        .unwrap_or(&lower);
    let is_address = ["doi.org/", "dx.doi.org/", "www.doi.org/"]
        .iter()
        .any(|p| address.starts_with(p));
    let doi = if is_address {
        // Only the path: query and fragment belong to the address.
        let start = lower.find("doi.org/").map_or(0, |i| i + "doi.org/".len());
        let path = &text[start..];
        let path = &path[..path.find(['?', '#']).unwrap_or(path.len())];
        percent_decode(path).ok_or_else(refused)?
    } else if lower.starts_with("doi:") {
        text[4..].trim_start().to_owned()
    } else {
        text.to_owned()
    };
    let valid = doi.len() <= 256
        && !doi.chars().any(|c| c.is_control() || c.is_whitespace())
        && doi.split_once('/').is_some_and(|(prefix, suffix)| {
            !suffix.is_empty()
                && prefix.strip_prefix("10.").is_some_and(|registrant| {
                    registrant
                        .split('.')
                        .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
                })
        });
    valid.then_some(doi).ok_or_else(refused)
}

fn percent_decode(text: &str) -> Option<String> {
    let mut bytes = text.bytes();
    let mut out = Vec::with_capacity(text.len());
    while let Some(byte) = bytes.next() {
        if byte == b'%' {
            let mut hex = || char::from(bytes.next()?).to_digit(16);
            out.push((hex()? * 16 + hex()?) as u8);
        } else {
            out.push(byte);
        }
    }
    String::from_utf8(out).ok()
}

/// Everything that could change the path, the slash included, is escaped.
fn encode(doi: &str) -> String {
    doi.bytes()
        .map(|b| match b {
            b'-' | b'.' | b'_' | b'~' => char::from(b).to_string(),
            b if b.is_ascii_alphanumeric() => char::from(b).to_string(),
            b => format!("%{b:02X}"),
        })
        .collect()
}

/// Where a redirect may lead. Plain HTTP on an allowed host is upgraded.
fn redirect_target(from: &Url, location: &str) -> Option<Url> {
    let mut url = from.join(location).ok()?;
    if url.scheme() == "http" {
        url.set_scheme("https").ok()?;
    }
    let host = url.host_str()?;
    let allowed = host == EXACT_HOST
        || HOSTS.iter().any(|h| {
            host.strip_suffix(h)
                .is_some_and(|sub| sub.is_empty() || sub.ends_with('.'))
        });
    (url.scheme() == "https"
        && allowed
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none())
    .then_some(url)
}

fn not_found(doi: &str) -> CoreError {
    CoreError::not_found(format!("No BibTeX record was found for {doi}"))
}

fn offline() -> CoreError {
    let mut error = CoreError::new(Code::Io, "The DOI service cannot be reached");
    error.detail = Some(json!({ "reason": "offline" }));
    error
}

fn failed(what: impl std::fmt::Display) -> CoreError {
    CoreError::new(Code::Io, format!("The DOI lookup failed: {what}"))
}

fn transport(error: ureq::Error) -> CoreError {
    match error {
        ureq::Error::Io(_)
        | ureq::Error::Timeout(_)
        | ureq::Error::HostNotFound
        | ureq::Error::ConnectionFailed => offline(),
        ureq::Error::BodyExceedsLimit(_) => failed("the reply is larger than 1 MB"),
        other => failed(other),
    }
}

pub(crate) struct Doi {
    agent: ureq::Agent,
    service: String,
    /// A fake on this computer. It is then the only place ever contacted.
    local: bool,
}

impl Default for Doi {
    fn default() -> Self {
        Self::new(SERVICE.into(), false)
    }
}

impl Doi {
    fn new(service: String, local: bool) -> Self {
        let tls = TlsConfig::builder()
            .root_certs(RootCerts::PlatformVerifier)
            .build();
        let mut config = ureq::Agent::config_builder()
            .user_agent("litcius-tex")
            .tls_config(tls)
            .https_only(!local)
            .http_status_as_error(false)
            // Each hop is checked here instead.
            .max_redirects(0);
        if local {
            config = config.proxy(None);
        }
        Self {
            agent: config.build().into(),
            service,
            local,
        }
    }

    /// `http://127.0.0.1:PORT` only, for tests and the development server.
    #[cfg(feature = "test-endpoints")]
    pub(crate) fn local(service: &str) -> Result<Self, CoreError> {
        service
            .strip_prefix("http://127.0.0.1:")
            .filter(|port| port.parse::<u16>().is_ok())
            .ok_or_else(|| CoreError::invalid_input("Only local test servers are allowed"))?;
        Ok(Self::new(service.to_owned(), true))
    }

    fn follow(&self, from: &Url, location: &str) -> Option<Url> {
        if !self.local {
            return redirect_target(from, location);
        }
        let url = from.join(location).ok()?;
        url.as_str()
            .starts_with(&format!("{}/", self.service))
            .then_some(url)
    }

    pub(crate) fn lookup(&self, input: &str) -> Result<String, CoreError> {
        let doi = normalize(input)?;
        let deadline = Instant::now() + TIMEOUT;
        let mut url = Url::parse(&format!("{}/{}", self.service, encode(&doi))).map_err(failed)?;
        for _ in 0..=MAX_REDIRECTS {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(offline());
            }
            let mut response = self
                .agent
                .get(url.as_str())
                .header("accept", "application/x-bibtex")
                .config()
                .timeout_global(Some(left))
                .build()
                .call()
                .map_err(transport)?;
            match response.status().as_u16() {
                200 => {
                    let bytes = response
                        .body_mut()
                        .with_config()
                        .limit(MAX_BYTES)
                        .read_to_vec()
                        .map_err(transport)?;
                    let text = String::from_utf8(bytes).map_err(|_| failed("not a text reply"))?;
                    let text = text.trim();
                    return text
                        .starts_with('@')
                        .then(|| text.to_owned())
                        .ok_or_else(|| not_found(&doi));
                }
                301 | 302 | 303 | 307 | 308 => {
                    let location = response
                        .headers()
                        .get("location")
                        .and_then(|v| v.to_str().ok())
                        .ok_or_else(|| failed("a redirect without a target"))?;
                    // Elsewhere is a publisher's web page: there is no record.
                    url = self.follow(&url, location).ok_or_else(|| not_found(&doi))?;
                }
                404 | 406 | 410 => return Err(not_found(&doi)),
                502..=504 => return Err(offline()),
                status => return Err(failed(format!("the service replied {status}"))),
            }
        }
        Err(failed("too many redirects"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dois_are_normalised() {
        for (input, doi) in [
            ("10.1000/182", "10.1000/182"),
            (" doi:10.1000/182 ", "10.1000/182"),
            ("DOI: 10.1000/AbC", "10.1000/AbC"),
            ("https://doi.org/10.1000/182", "10.1000/182"),
            ("http://dx.doi.org/10.1000%2F182?utm=1#x", "10.1000/182"),
            ("doi.org/10.1000.10/a(b)<c>:d", "10.1000.10/a(b)<c>:d"),
        ] {
            assert_eq!(normalize(input).unwrap(), doi, "{input}");
        }
        for input in [
            "",
            "10.1000",
            "10.1000/",
            "10./x",
            "11.1000/x",
            "10.abc/x",
            "10.1000/a b",
            "10.1000/a\nb",
            "https://example.org/10.1000/182",
            "https://doi.org.example.org/10.1000/182",
            "https://doi.org/%ff",
            "https://doi.org/10.1000%2",
        ] {
            assert_eq!(
                normalize(input).unwrap_err().code,
                Code::InvalidInput,
                "{input:?}"
            );
        }
        assert_eq!(encode("10.1000/../a?b#c"), "10.1000%2F..%2Fa%3Fb%23c");
    }

    #[test]
    fn redirects_stay_on_the_allowed_hosts_and_on_https() {
        let from = Url::parse("https://doi.org/x").unwrap();
        let to = |l: &str| redirect_target(&from, l).map(String::from);
        for good in [
            "/y",
            "https://api.crossref.org/v1/works/x/transform",
            "https://api.datacite.org/dois/x",
            "https://dx.doi.org/x",
            "https://data.crosscite.org/x",
        ] {
            assert!(to(good).is_some(), "{good}");
        }
        assert_eq!(
            to("http://data.crossref.org/x").as_deref(),
            Some("https://data.crossref.org/x")
        );
        for bad in [
            "https://example.org/x",
            "https://evildoi.org/x",
            "https://crosscite.org/x",
            "https://a.data.crosscite.org/x",
            "https://doi.org.example.org/x",
            "https://user@doi.org/x",
            "https://doi.org:8443/x",
            "file:///etc/passwd",
            "//127.0.0.1/x",
        ] {
            assert_eq!(to(bad), None, "{bad}");
        }
    }
}
