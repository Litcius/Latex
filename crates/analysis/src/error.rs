use litcius_workspace as ws;
use serde::Serialize;
use serde_json::Value;

/// The codes of the backend contract.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Code {
    NotFound,
    Exists,
    Conflict,
    InvalidPath,
    InvalidInput,
    ToolMissing,
    Cancelled,
    Io,
}

#[derive(Debug, Clone, Serialize)]
pub struct Error {
    pub code: Code,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<Value>,
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    /// For a transport: the operation could not be run at all.
    pub fn failed(message: impl Into<String>) -> Self {
        Self::new(Code::Io, message)
    }

    pub(crate) fn new(code: Code, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            detail: None,
        }
    }

    pub(crate) fn with(mut self, detail: Value) -> Self {
        self.detail = Some(detail);
        self
    }
}

pub(crate) fn invalid(message: impl Into<String>) -> Error {
    Error::new(Code::InvalidInput, message)
}

pub(crate) fn not_found(message: impl Into<String>) -> Error {
    Error::new(Code::NotFound, message)
}

pub(crate) fn conflict(message: impl Into<String>) -> Error {
    Error::new(Code::Conflict, message)
}

pub(crate) fn cancelled() -> Error {
    Error::new(Code::Cancelled, "cancelled")
}

impl From<ws::Error> for Error {
    fn from(e: ws::Error) -> Self {
        let code = match e.code {
            ws::Code::NotFound => Code::NotFound,
            ws::Code::Conflict | ws::Code::Busy => Code::Conflict,
            ws::Code::InvalidPath => Code::InvalidPath,
            ws::Code::InvalidInput | ws::Code::Unsupported => Code::InvalidInput,
            ws::Code::Io => Code::Io,
        };
        Error::new(code, e.message)
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        let code = match e.kind() {
            std::io::ErrorKind::NotFound => Code::NotFound,
            std::io::ErrorKind::AlreadyExists => Code::Exists,
            _ => Code::Io,
        };
        Error::new(code, e.to_string())
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.code, self.message)
    }
}

impl std::error::Error for Error {}
