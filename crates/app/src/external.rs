//! Which links may be handed to the operating system to open.

use litcius_core::CoreError;
use url::Url;

const MAX_LEN: usize = 2048;

/// Returns the normalised form of an `https`, `http` or `mailto` link. Anything
/// else is refused, so a document cannot make the system open a local file, a
/// network share or a program through some registered protocol handler.
pub fn external_url(input: &str) -> Result<String, CoreError> {
    let refused = || CoreError::invalid_input("Only web and e-mail links can be opened");
    // The parser would silently drop or rewrite these.
    if input.len() > MAX_LEN
        || input
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
    {
        return Err(refused());
    }
    let lower = input.to_ascii_lowercase();
    let web = lower.starts_with("https://") || lower.starts_with("http://");
    if !web && !lower.starts_with("mailto:") {
        return Err(refused());
    }
    let url = Url::parse(input).map_err(|_| refused())?;
    let ok = match url.scheme() {
        "https" | "http" => {
            // "https:///path" parses with the first segment as the host.
            !input[url.scheme().len() + 3..].starts_with('/')
                && url.host_str().is_some_and(|host| !host.is_empty())
                && url.username().is_empty()
                && url.password().is_none()
        }
        // Some mail programs honour `attach=`, which would name a local file.
        "mailto" => {
            url.path().contains('@')
                && !url.path().starts_with('/')
                && url.query_pairs().all(|(key, _)| {
                    ["subject", "body", "cc", "bcc"]
                        .iter()
                        .any(|k| key.eq_ignore_ascii_case(k))
                })
        }
        _ => false,
    };
    ok.then(|| url.into()).ok_or_else(refused)
}

#[cfg(test)]
mod tests {
    use super::external_url;

    #[test]
    fn web_and_mail_links_are_allowed() {
        for url in [
            "https://github.com/login/device",
            "HTTP://example.org/a?b=1#c",
            "https://127.0.0.1:8080/x",
            "mailto:someone@example.org",
            "mailto:someone@example.org?subject=Hi&body=a%20b",
        ] {
            assert!(external_url(url).is_ok(), "{url}");
        }
    }

    #[test]
    fn everything_else_is_refused() {
        let long = format!("https://example.org/{}", "a".repeat(3000));
        for url in [
            "",
            "github.com",
            "//example.org/x",
            "https:example.org",
            "https://",
            "https:///etc/passwd",
            "https://user:secret@example.org",
            "https://exa mple.org",
            " https://example.org",
            "https://example.org\n",
            "https:\\\\server\\share",
            "\\\\server\\share\\x.exe",
            "C:\\Windows\\System32\\calc.exe",
            "/etc/passwd",
            "file:///etc/passwd",
            "smb://server/share",
            "javascript:alert(1)",
            "data:text/html,hi",
            "ms-msdt:/id",
            "tel:123",
            "mailto:",
            "mailto:nobody",
            "mailto:a@example.org?attach=/etc/passwd",
            "mailto:a@example.org?Attachment=x",
            long.as_str(),
        ] {
            assert!(external_url(url).is_err(), "{url:?}");
        }
    }
}
