//! Runs a request once, however often it is delivered. Tauri sends an IPC
//! request again over its fallback channel when the first answer did not reach
//! the page, so without this a save or a copy could happen twice.

use std::collections::HashMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use serde_json::Value;

/// A second delivery follows within moments.
const KEEP: Duration = Duration::from_secs(60);
const MAX_FINISHED: usize = 64;

type Reply<E> = Result<Value, E>;

struct Slot<E> {
    reply: OnceLock<Reply<E>>,
    finished: OnceLock<Instant>,
}

impl<E> Default for Slot<E> {
    fn default() -> Self {
        Self {
            reply: OnceLock::new(),
            finished: OnceLock::new(),
        }
    }
}

type Slots<E> = HashMap<String, Arc<Slot<E>>>;

pub struct Once<E> {
    slots: Mutex<Slots<E>>,
    /// Operations that only read, so repeating them is harmless and their
    /// replies, which can be large, need not be kept.
    read_only: &'static [&'static str],
    /// The reply to a request whose work panicked.
    panicked: fn() -> E,
}

impl<E: Clone> Once<E> {
    pub fn new(read_only: &'static [&'static str], panicked: fn() -> E) -> Self {
        Self {
            slots: Mutex::default(),
            read_only,
            panicked,
        }
    }

    fn slots(&self) -> MutexGuard<'_, Slots<E>> {
        self.slots.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The reply to request `id`: from `work`, or from the delivery of the same
    /// request that came first, waiting for it if it is still running.
    pub fn run(&self, id: &str, name: &str, work: impl FnOnce() -> Reply<E>) -> Reply<E> {
        if self.read_only.contains(&name) {
            return work();
        }
        let slot = {
            let mut slots = self.slots();
            prune(&mut slots);
            slots.entry(format!("{name} {id}")).or_default().clone()
        };
        // A panic becomes the reply: left unanswered, the slot would never be
        // dropped and a waiting duplicate would run the request a second time.
        let reply = slot
            .reply
            .get_or_init(|| {
                catch_unwind(AssertUnwindSafe(work)).unwrap_or_else(|_| Err((self.panicked)()))
            })
            .clone();
        let _ = slot.finished.set(Instant::now());
        reply
    }
}

/// Forgets old replies; requests still running are always kept.
fn prune<E>(slots: &mut Slots<E>) {
    slots.retain(|_, slot| slot.finished.get().is_none_or(|t| t.elapsed() < KEEP));
    let mut finished: Vec<(Instant, String)> = slots
        .iter()
        .filter_map(|(key, slot)| Some((*slot.finished.get()?, key.clone())))
        .collect();
    if finished.len() >= MAX_FINISHED {
        finished.sort();
        for (_, key) in &finished[..=finished.len() - MAX_FINISHED] {
            slots.remove(key);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicU32, Ordering};

    #[test]
    fn a_repeated_delivery_gets_the_first_reply_without_running_again() {
        let once = Once::new(&["fsReadText"], || "panicked");
        let runs = AtomicU32::new(0);
        let call = |id: &str, name: &str| {
            once.run(id, name, || {
                std::thread::sleep(Duration::from_millis(50));
                Ok(json!(runs.fetch_add(1, Ordering::SeqCst)))
            })
            .unwrap()
        };
        // The second arrives while the first is still running.
        let (a, b) = std::thread::scope(|scope| {
            let first = scope.spawn(|| call("1", "fsDuplicate"));
            let second = call("1", "fsDuplicate");
            (first.join().unwrap(), second)
        });
        assert_eq!((a, b, runs.load(Ordering::SeqCst)), (json!(0), json!(0), 1));
        assert_eq!(call("1", "fsDuplicate"), json!(0));
        assert_eq!(call("2", "fsDuplicate"), json!(1));
        call("3", "fsReadText");
        call("3", "fsReadText");
        assert_eq!(runs.load(Ordering::SeqCst), 4);
        for n in 0..200 {
            once.run(&format!("x{n}"), "syncNow", || Ok(Value::Null))
                .unwrap();
        }
        assert!(once.slots().len() <= MAX_FINISHED);
    }

    #[test]
    fn a_panic_is_the_reply_and_leaves_nothing_stuck() {
        let once = Once::new(&["fsReadText"], || "panicked");
        let failed = once.run("1", "fsDuplicate", || panic!("boom"));
        assert_eq!(failed.unwrap_err(), "panicked");
        // The duplicate is not run again, and the slot can be dropped.
        let again = once.run("1", "fsDuplicate", || Ok(json!("ran")));
        assert!(again.is_err());
        assert!(once.slots()["fsDuplicate 1"].finished.get().is_some());
    }
}
