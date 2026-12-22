//! GitHub sync for Litcius TeX. See `docs/architecture/github-sync.md`.
//!
//! The local folder stays authoritative: saving never waits for the network.
//! Every operation of [`GithubSync`] blocks its caller (some use the network),
//! except [`GithubSync::notify_saved`].

mod api;
mod dispatch;
mod error;
mod repo;
mod scheduler;
mod state;
mod sync;
mod token;
mod transport;
mod types;

#[cfg(test)]
mod tests;

use std::sync::{Mutex, MutexGuard, PoisonError};

pub use api::sanitize_repo_name;
pub use dispatch::OPERATIONS;
pub use error::{ErrorCode, Result, SyncError};
pub use sync::{GithubSync, Options};
pub use token::{KeyringStore, Token, TokenStore};
pub use types::*;

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
