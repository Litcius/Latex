use serde::Serialize;

/// Failure category, stable across implementations.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Code {
    NotFound,
    /// Something changed since it was read; nothing was overwritten.
    Conflict,
    InvalidPath,
    InvalidInput,
    /// Written by a newer major version, so this library only reads it.
    Unsupported,
    /// Another process holds the lock.
    Busy,
    Io,
}

#[derive(Debug, Clone, Serialize)]
pub struct Error {
    pub code: Code,
    pub message: String,
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub(crate) fn new(code: Code, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
    pub(crate) fn conflict(m: impl Into<String>) -> Self {
        Self::new(Code::Conflict, m)
    }
    pub(crate) fn path(m: impl Into<String>) -> Self {
        Self::new(Code::InvalidPath, m)
    }
    pub(crate) fn input(m: impl Into<String>) -> Self {
        Self::new(Code::InvalidInput, m)
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.code, self.message)
    }
}

impl std::error::Error for Error {}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        let code = match e.kind() {
            std::io::ErrorKind::NotFound => Code::NotFound,
            std::io::ErrorKind::WouldBlock => Code::Busy,
            _ => Code::Io,
        };
        Self::new(code, e.to_string())
    }
}
