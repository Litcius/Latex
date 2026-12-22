use serde::Serialize;

/// Error codes of the backend contract.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorCode {
    NotFound,
    Exists,
    Conflict,
    InvalidPath,
    NotTrusted,
    InvalidInput,
    ToolMissing,
    Cancelled,
    Io,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SyncError {
    pub code: ErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<serde_json::Value>,
}

impl SyncError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            detail: None,
        }
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidInput, message)
    }

    /// Sign-in is missing or was rejected; the UI reacts to the detail.
    pub fn auth_required(message: impl Into<String>) -> Self {
        Self::invalid(message).with_detail(serde_json::json!({ "reason": "authRequired" }))
    }

    pub fn io(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Io, message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::NotFound, message)
    }

    #[must_use]
    pub fn with_detail(mut self, detail: impl Into<serde_json::Value>) -> Self {
        self.detail = Some(detail.into());
        self
    }
}

impl std::fmt::Display for SyncError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for SyncError {}

impl From<std::io::Error> for SyncError {
    fn from(e: std::io::Error) -> Self {
        Self::io(e.to_string())
    }
}

/// libgit2 fails some calls without saying why, and then reports "no error".
fn reason(e: &git2::Error) -> &str {
    match e.message() {
        "" | "no error" => "no reason was given by the system",
        message => message,
    }
}

/// The message with libgit2's class and code, so a failure can be traced.
pub(crate) fn describe(e: &git2::Error) -> String {
    let text = format!("{} ({:?}/{:?})", reason(e), e.class(), e.code());
    crate::token::scrub(&text, None)
}

/// Failures that a moment later may not happen: a lock or a file held open.
pub(crate) fn is_transient(e: &git2::Error) -> bool {
    use git2::ErrorClass::{Filesystem, Indexer, None as Unset, Os};
    e.code() == git2::ErrorCode::Locked || matches!(e.class(), Os | Filesystem | Indexer | Unset)
}

impl From<git2::Error> for SyncError {
    fn from(e: git2::Error) -> Self {
        let mut detail = serde_json::json!({ "git": describe(&e) });
        if is_transient(&e) {
            detail["transient"] = true.into();
        }
        Self::io("Git operation failed").with_detail(detail)
    }
}

impl SyncError {
    pub(crate) fn transient(&self) -> bool {
        self.detail.as_ref().is_some_and(|d| d["transient"] == true)
    }

    /// The message with the underlying cause, for showing and logging.
    pub(crate) fn full(&self) -> String {
        let detail = self.detail.as_ref();
        match detail.and_then(|d| d.as_str().or_else(|| d["git"].as_str())) {
            Some(cause) => format!("{}: {cause}", self.message),
            None => self.message.clone(),
        }
    }
}

pub type Result<T> = std::result::Result<T, SyncError>;

#[cfg(test)]
mod tests {
    use super::*;
    use git2::{ErrorClass, ErrorCode as Git};

    #[test]
    fn a_silent_libgit2_failure_is_named_and_retried() {
        let silent = git2::Error::new(Git::GenericError, ErrorClass::None, "no error");
        let shown = SyncError::from(silent);
        assert!(shown.transient());
        assert!(!shown.full().contains("no error"), "{}", shown.full());
        assert!(shown.full().contains("None/GenericError"));
        let invalid = git2::Error::new(Git::Invalid, ErrorClass::Reference, "bad name");
        assert!(!SyncError::from(invalid).transient());
    }
}
