use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{Result, SyncError};
use crate::sync::GithubSync;
use crate::types::{Resolution, SyncConfig};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Args<T> {
    project_id: String,
    #[serde(flatten)]
    rest: T,
}

#[derive(Deserialize)]
struct Nothing {}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Connect {
    repo_name: String,
    #[serde(default = "private_by_default")]
    private: bool,
}

fn private_by_default() -> bool {
    true
}

fn parse<T: DeserializeOwned>(args: Value) -> Result<T> {
    // The error text of serde could quote a token, so it is not passed on.
    serde_json::from_value(args).map_err(|_| SyncError::invalid("Invalid arguments"))
}

fn reply<T: Serialize>(value: Result<T>) -> Result<Value> {
    serde_json::to_value(value?).map_err(|e| SyncError::io(e.to_string()))
}

/// Every operation [`GithubSync::dispatch`] handles. Callers route by these
/// exact names: a prefix test would also catch the core's `synctex*`.
pub const OPERATIONS: [&str; 15] = [
    "githubAuthStatus",
    "githubDeviceStart",
    "githubDevicePoll",
    "githubSetToken",
    "githubSignOut",
    "syncConnect",
    "syncStatus",
    "syncNow",
    "syncNotifySaved",
    "syncSetConfig",
    "syncGetConfig",
    "syncConflictRead",
    "syncConflictResolve",
    "gitLog",
    "gitReadFile",
];

impl GithubSync {
    /// Runs a contract operation. `None` when `name` is not one of this crate's.
    pub fn dispatch(&self, name: &str, args: Value) -> Option<Result<Value>> {
        type Handler = fn(&GithubSync, Value) -> Result<Value>;
        let handler: Handler = match name {
            "githubAuthStatus" => |s, _| reply(Ok(s.auth_status())),
            "githubDeviceStart" => |s, _| reply(s.device_start()),
            "githubDevicePoll" => |s, _| reply(s.device_poll()),
            "githubSetToken" => |s, a| {
                #[derive(Deserialize)]
                struct A {
                    token: String,
                }
                let a: A = parse(a)?;
                let token = zeroize::Zeroizing::new(a.token);
                reply(s.set_token(&token))
            },
            "githubSignOut" => |s, _| reply(s.sign_out()),
            "syncConnect" => |s, a| {
                let a: Args<Connect> = parse(a)?;
                reply(s.connect(&a.project_id, &a.rest.repo_name, a.rest.private))
            },
            "syncStatus" => |s, a| {
                let a: Args<Nothing> = parse(a)?;
                reply(s.status(&a.project_id))
            },
            "syncNow" => |s, a| {
                let a: Args<Nothing> = parse(a)?;
                reply(s.sync_now(&a.project_id))
            },
            "syncNotifySaved" => |s, a| {
                #[derive(Deserialize)]
                struct A {
                    manual: bool,
                }
                let a: Args<A> = parse(a)?;
                reply(s.notify_saved(&a.project_id, a.rest.manual))
            },
            "syncSetConfig" => |s, a| {
                #[derive(Deserialize)]
                struct A {
                    config: SyncConfig,
                }
                let a: Args<A> = parse(a)?;
                reply(s.set_config(&a.project_id, a.rest.config))
            },
            "syncGetConfig" => |s, a| {
                let a: Args<Nothing> = parse(a)?;
                reply(s.get_config(&a.project_id))
            },
            "syncConflictRead" => |s, a| {
                #[derive(Deserialize)]
                struct A {
                    path: String,
                }
                let a: Args<A> = parse(a)?;
                reply(s.conflict_read(&a.project_id, &a.rest.path))
            },
            "syncConflictResolve" => |s, a| {
                #[derive(Deserialize)]
                struct A {
                    resolutions: Vec<Resolution>,
                }
                let a: Args<A> = parse(a)?;
                reply(s.conflict_resolve(&a.project_id, &a.rest.resolutions))
            },
            "gitLog" => |s, a| {
                #[derive(Deserialize)]
                struct A {
                    path: Option<String>,
                    limit: usize,
                }
                let a: Args<A> = parse(a)?;
                reply(s.log(&a.project_id, a.rest.path.as_deref(), a.rest.limit))
            },
            "gitReadFile" => |s, a| {
                #[derive(Deserialize)]
                struct A {
                    commit: String,
                    path: String,
                }
                let a: Args<A> = parse(a)?;
                reply(s.read_file(&a.project_id, &a.rest.commit, &a.rest.path))
            },
            _ => return None,
        };
        Some(handler(self, args))
    }
}
