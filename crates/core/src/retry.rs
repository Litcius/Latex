//! Windows refuses to replace, remove or open a file that another program
//! (a virus scanner, an editor, a sync client) or another thread holds open.
//! Such holds are short, so the operation is tried again for a moment.

use std::io;
use std::path::Path;
use std::time::{Duration, Instant};

const PATIENCE: Duration = Duration::from_secs(2);

/// Access denied, sharing and lock violations, and a mapped section.
fn is_busy(raw_os_error: Option<i32>) -> bool {
    matches!(raw_os_error, Some(5 | 32 | 33 | 1224))
}

fn retry<T>(
    busy: impl Fn(&io::Error) -> bool,
    patience: Duration,
    mut op: impl FnMut() -> io::Result<T>,
) -> io::Result<T> {
    let end = Instant::now() + patience;
    let mut pause = Duration::from_millis(5);
    loop {
        match op() {
            Err(e) if busy(&e) && Instant::now() < end => {
                std::thread::sleep(pause);
                pause = (pause * 2).min(Duration::from_millis(100));
            }
            other => return other,
        }
    }
}

/// Runs `op`, again while Windows reports the file as in use. Elsewhere the
/// same numbers mean other things, so it runs once.
pub fn on_busy<T>(op: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    retry(|e| cfg!(windows) && is_busy(e.raw_os_error()), PATIENCE, op)
}

pub fn rename(from: impl AsRef<Path>, to: impl AsRef<Path>) -> io::Result<()> {
    on_busy(|| std::fs::rename(from.as_ref(), to.as_ref()))
}

pub fn remove_file(path: impl AsRef<Path>) -> io::Result<()> {
    on_busy(|| std::fs::remove_file(path.as_ref()))
}

pub fn read(path: impl AsRef<Path>) -> io::Result<Vec<u8>> {
    on_busy(|| std::fs::read(path.as_ref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fails(times: u32, code: i32, patience: Duration) -> (io::Result<()>, u32) {
        let mut calls = 0;
        let result = retry(
            |e| is_busy(e.raw_os_error()),
            patience,
            || {
                calls += 1;
                if calls <= times {
                    Err(io::Error::from_raw_os_error(code))
                } else {
                    Ok(())
                }
            },
        );
        (result, calls)
    }

    #[test]
    fn busy_files_are_tried_again_but_not_for_ever() {
        for code in [5, 32, 33, 1224] {
            let (result, calls) = fails(3, code, PATIENCE);
            assert!(result.is_ok() && calls == 4, "{code}");
        }
        let (result, calls) = fails(3, 2, PATIENCE);
        assert!(result.is_err() && calls == 1);
        let (result, _) = fails(u32::MAX, 32, Duration::from_millis(30));
        assert!(result.is_err());
    }

    #[cfg(windows)]
    #[test]
    fn a_file_held_open_by_another_program_is_still_replaced() {
        use std::os::windows::fs::OpenOptionsExt as _;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("main.tex");
        std::fs::write(&path, "old").unwrap();
        // No sharing at all, as some editors and scanners open files.
        let held = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .unwrap();
        let holder = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(200));
            drop(held);
        });
        crate::fsops::atomic_write(&path, b"new").unwrap();
        holder.join().unwrap();
        assert_eq!(read(&path).unwrap(), b"new");
    }
}
