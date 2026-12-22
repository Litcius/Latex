//! Debounced recursive watcher for one project.
use crate::event::{CoreEvent, EventSink};
use notify::{EventKind, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::{mpsc, Arc};
use std::time::Duration;

const DEBOUNCE: Duration = Duration::from_millis(150);

/// Dropping the handle stops the watcher and its thread.
pub struct WatchHandle {
    _watcher: notify::RecommendedWatcher,
}

pub fn start(root: PathBuf, project_id: String, sink: Arc<dyn EventSink>) -> Option<WatchHandle> {
    let (tx, rx) = mpsc::channel::<PathBuf>();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let Ok(event) = event else { return };
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        for path in event.paths {
            let _ = tx.send(path);
        }
    })
    .ok()?;
    watcher.watch(&root, RecursiveMode::Recursive).ok()?;
    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            let mut batch = vec![first];
            // Collect until quiet, but never hold a busy stream for too long.
            let started = std::time::Instant::now();
            while started.elapsed() < DEBOUNCE * 5 {
                match rx.recv_timeout(DEBOUNCE) {
                    Ok(p) => batch.push(p),
                    Err(_) => break,
                }
            }
            let paths: BTreeSet<String> = batch
                .iter()
                .filter_map(|p| crate::paths::to_relative(&root, p))
                .filter(|rel| {
                    !rel.split('/').any(|part| {
                        crate::fsops::is_private_dir(part)
                            || part.starts_with(crate::fsops::TEMP_PREFIX)
                    })
                })
                .collect();
            if !paths.is_empty() {
                sink.emit(CoreEvent::FsChanged {
                    project_id: project_id.clone(),
                    paths: paths.into_iter().collect(),
                });
            }
        }
    });
    Some(WatchHandle { _watcher: watcher })
}
