//! Wire types of the contract and the traits the application provides.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubAccount {
    pub login: String,
    pub avatar_url: Option<String>,
    pub persistent: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubAuth {
    pub account: Option<GithubAccount>,
    pub device_flow_available: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCode {
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in_secs: u64,
    pub interval_secs: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PollState {
    Pending,
    Authorized,
    Expired,
    Denied,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct DevicePollResult {
    pub state: PollState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SyncState {
    Disconnected,
    Idle,
    Pending,
    Syncing,
    Offline,
    AuthRequired,
    Conflict,
    Paused,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub project_id: String,
    pub state: SyncState,
    pub repo_url: Option<String>,
    pub branch: Option<String>,
    pub ahead: u32,
    pub last_synced_at: Option<String>,
    pub message: Option<String>,
    pub conflicts: Vec<String>,
    pub skipped: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfig {
    pub auto: bool,
    pub quiet_secs: u32,
    pub max_wait_secs: u32,
}

impl Default for SyncConfig {
    fn default() -> Self {
        Self {
            auto: true,
            quiet_secs: 20,
            max_wait_secs: 120,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub id: String,
    pub short_id: String,
    pub message: String,
    pub author: String,
    pub time: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ConflictContent {
    pub base: Option<String>,
    pub ours: Option<String>,
    pub theirs: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Choice {
    Ours,
    Theirs,
    Merged,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Resolution {
    pub path: String,
    pub choice: Choice,
    #[serde(default)]
    pub text: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FileText {
    pub text: String,
}

/// Looks up the root folder of an open project.
pub trait ProjectRoots: Send + Sync {
    fn project_root(&self, project_id: &str) -> Option<PathBuf>;
}

/// Takes the snapshot that precedes a merge. An error aborts the merge.
pub type TakeSnapshot<'a> = dyn FnMut() -> Result<(), String> + 'a;

/// Protects the working files while a merge changes them.
pub trait MergeGuard: Send + Sync {
    /// Runs `merge` once with saves to the project blocked. `merge` calls the
    /// snapshot function before its first write; taking it must not try to
    /// block saves again. An error means `merge` could not be run.
    fn guard_merge(
        &self,
        project_id: &str,
        root: &Path,
        merge: &mut dyn FnMut(&mut TakeSnapshot<'_>),
    ) -> Result<(), String>;

    /// Project-relative paths a merge wrote or removed.
    fn files_changed(&self, _project_id: &str, _paths: &[String]) {}
}

/// Receives `syncChanged` events. Called from background threads, sometimes
/// while a project is locked: do not call back into `GithubSync` from here.
pub trait SyncEvents: Send + Sync {
    fn sync_changed(&self, status: &SyncStatus);
}
