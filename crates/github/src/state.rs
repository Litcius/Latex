//! What is remembered between runs, kept in the application data folder. The
//! remote address lives here and not in the project, which is untrusted.

use std::fs;
use std::io::Write as _;
use std::path::Path;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::error::{Result, SyncError};
use crate::types::SyncConfig;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct RemoteRepo {
    pub owner: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct ConflictState {
    pub theirs: String,
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct ProjectState {
    pub remote: Option<RemoteRepo>,
    /// Matches a file inside `.git`, so a different project later placed at the
    /// same path is not pushed to this repository.
    pub marker: String,
    pub config: SyncConfig,
    /// The commit the remote is known to have.
    pub synced: Option<String>,
    pub last_synced_at: Option<u64>,
    pub conflict: Option<ConflictState>,
    pub skipped: Vec<String>,
    /// A repository creation whose outcome is not known yet.
    pub creating: Option<Creating>,
    /// A merge being written to the working files, until the branch has it.
    pub merging: Option<Merging>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Merging {
    pub from: String,
    pub to: String,
    /// Every file was written; only the branch is left to move.
    pub applied: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Creating {
    pub name: String,
    pub at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Account {
    pub login: String,
    pub id: u64,
    pub avatar_url: Option<String>,
}

impl Account {
    pub fn noreply(&self) -> String {
        format!("{}+{}@users.noreply.github.com", self.id, self.login)
    }
}

pub(crate) fn load<T: DeserializeOwned>(path: &Path) -> Option<T> {
    // A scanner holding the file must not look like "never connected".
    serde_json::from_slice(&litcius_core::retry::read(path).ok()?).ok()
}

pub(crate) fn save<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| SyncError::io("Invalid state path"))?;
    fs::create_dir_all(dir)?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    let json = serde_json::to_vec_pretty(value).map_err(|e| SyncError::io(e.to_string()))?;
    temp.write_all(&json)?;
    persist(temp, path)
}

/// `NamedTempFile::persist`, repeated while the target is held open.
pub(crate) fn persist(temp: tempfile::NamedTempFile, path: &Path) -> Result<()> {
    let mut temp = Some(temp);
    litcius_core::retry::on_busy(|| {
        let Some(file) = temp.take() else {
            return Err(std::io::ErrorKind::NotFound.into());
        };
        file.persist(path).map(drop).map_err(|e| {
            temp = Some(e.file);
            e.error
        })
    })
    .map_err(|e| SyncError::io(e.to_string()))
}

/// RFC 3339 in UTC, for seconds since 1970.
pub(crate) fn rfc3339(secs: i64) -> String {
    let (days, time) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Civil date from day count (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        time / 3600,
        time / 60 % 60,
        time % 60
    )
}

#[cfg(test)]
mod tests {
    #[test]
    fn formats_time() {
        assert_eq!(super::rfc3339(0), "1970-01-01T00:00:00Z");
        assert_eq!(super::rfc3339(1_709_209_845), "2024-02-29T12:30:45Z");
    }
}
