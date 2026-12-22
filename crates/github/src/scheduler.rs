//! One worker thread per project: decides when to sync, never blocks callers.

use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use crate::lock;
use crate::types::SyncConfig;

#[derive(Debug, Clone, Copy)]
pub(crate) struct Timing {
    /// Length of one configured "second".
    pub second: Duration,
    pub backoff_base: Duration,
    pub backoff_max: Duration,
    pub max_file: u64,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            second: Duration::from_secs(1),
            backoff_base: Duration::from_secs(5),
            backoff_max: Duration::from_secs(300),
            max_file: 100 * 1024 * 1024,
        }
    }
}

/// Why the last sync did not finish.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Problem {
    Offline(String),
    Auth,
    Conflict,
    Error(String),
    /// A lock or a busy file: the cycle is run again a few times.
    Transient(String),
}

#[derive(Debug, Default)]
pub(crate) struct Schedule {
    /// First and latest save not yet picked up.
    pub saves: Option<(Instant, Instant)>,
    /// Sync as soon as possible.
    pub now: bool,
    pub retry_at: Option<Instant>,
    pub attempts: u32,
    pub running: bool,
    pub worker: bool,
    pub problem: Option<Problem>,
}

impl Schedule {
    pub fn saved(&mut self) {
        let now = Instant::now();
        let first = self.saves.map_or(now, |s| s.0);
        self.saves = Some((first, now));
    }

    pub fn due(&self, config: &SyncConfig, timing: &Timing) -> Option<Instant> {
        if self.now {
            return Some(Instant::now());
        }
        if !config.auto {
            return None;
        }
        match self.saves {
            Some((first, last)) => Some(
                (last + timing.second * config.quiet_secs)
                    .min(first + timing.second * config.max_wait_secs),
            ),
            None => self.retry_at,
        }
    }

    /// Records a finished run and plans a retry when the network was the problem.
    pub fn finished(&mut self, problem: Option<Problem>, timing: &Timing) {
        self.retry_at = None;
        if matches!(problem, Some(Problem::Offline(_))) {
            let exp = timing
                .backoff_base
                .saturating_mul(1 << self.attempts.min(16))
                .min(timing.backoff_max);
            self.attempts += 1;
            self.retry_at = Some(Instant::now() + exp.mul_f64(0.5 + fastrand::f64() / 2.0));
        } else {
            self.attempts = 0;
        }
        self.problem = problem;
    }
}

pub(crate) struct Project {
    pub root: PathBuf,
    pub id: Mutex<String>,
    /// Held while Git or the working files are being changed.
    pub work: Mutex<()>,
    pub schedule: Mutex<Schedule>,
    pub changed: Condvar,
}

impl Project {
    pub fn new(root: PathBuf, id: String) -> Arc<Self> {
        Arc::new(Self {
            root,
            id: Mutex::new(id),
            work: Mutex::default(),
            schedule: Mutex::default(),
            changed: Condvar::new(),
        })
    }

    pub fn id(&self) -> String {
        lock(&self.id).clone()
    }

    pub fn wait<'a>(
        &self,
        guard: MutexGuard<'a, Schedule>,
        timeout: Option<Duration>,
    ) -> MutexGuard<'a, Schedule> {
        match timeout {
            Some(t) => {
                self.changed
                    .wait_timeout(guard, t)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0
            }
            None => self
                .changed
                .wait(guard)
                .unwrap_or_else(PoisonError::into_inner),
        }
    }
}
