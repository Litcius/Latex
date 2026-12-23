//! Puts a finished temporary file in place without overwriting something that
//! changed in the meantime.
//!
//! The target is checked immediately before the move. Where the system can
//! exchange two files in one step (`renameat2` on Linux, `renamex_np` on macOS,
//! `ReplaceFileW` on Windows), what was actually replaced is checked again and
//! put back if it is not what was expected, so a program that saves by renaming
//! a file into place cannot lose its version. What remains: a program that
//! rewrites the file in place, through a handle it opened before the exchange,
//! still writes into the replaced file; and a file system that cannot exchange
//! leaves the moment between the last check and the rename.

use std::io;
use std::path::{Path, PathBuf};

use crate::fsops::{unique_id, TEMP_PREFIX};

/// Whether the file at the given path is what the caller means to replace.
pub type Matches<'a> = &'a dyn Fn(&Path) -> io::Result<bool>;

/// Moves `temp` to `target`, only if `target` is still as expected: absent for
/// `None`, otherwise a file that `expected` accepts. Returns `false`, leaving
/// `target` as it is, if not. `temp` is used up either way. `checked` runs
/// between the last check and the move, for tests to interfere at that point.
pub fn replace_if(
    temp: &Path,
    target: &Path,
    expected: Option<Matches>,
    checked: &dyn Fn(),
) -> io::Result<bool> {
    let result = match expected {
        None => {
            checked();
            create(temp, target)
        }
        Some(matches) => replace(temp, target, matches, checked),
    };
    if !matches!(result, Ok(true)) {
        let _ = std::fs::remove_file(temp);
    }
    result
}

fn create(temp: &Path, target: &Path) -> io::Result<bool> {
    match crate::retry::on_busy(|| sys::rename_new(temp, target)) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(false),
        // A file system without a way to refuse: check and rename.
        Err(_) if target.symlink_metadata().is_err() => {
            crate::retry::rename(temp, target).map(|()| true)
        }
        Err(e) => Err(e),
    }
}

fn replace(temp: &Path, target: &Path, matches: Matches, checked: &dyn Fn()) -> io::Result<bool> {
    let is_expected = |path: &Path| match matches(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        other => other,
    };
    if !is_expected(target)? {
        return Ok(false);
    }
    checked();
    let old = match sys::exchange(temp, target) {
        Ok(old) => old,
        // Gone since the check.
        Err(_) if target.symlink_metadata().is_err() => return Ok(false),
        // No exchange here.
        Err(_) => return crate::retry::rename(temp, target).map(|()| true),
    };
    let ours = std::fs::read(target).ok();
    let found = is_expected(&old);
    if matches!(found, Ok(true)) {
        // Ours is in place; a leftover is only clutter.
        let _ = crate::retry::remove_file(&old);
        return Ok(true);
    }
    // Someone else's version was replaced: put it back.
    let removed = sys::exchange(&old, target)?;
    if ours.is_some() && std::fs::read(&removed).ok() == ours {
        let _ = crate::retry::remove_file(&removed);
    } else {
        // Written yet again in between: keep that version beside the file.
        let _ = crate::retry::rename(&removed, beside(target));
    }
    found
}

/// The name `ReplaceFileW` moves the old file to. It says which file that was,
/// so that [`restore_interrupted`] can put it back.
#[cfg_attr(not(windows), allow(dead_code))]
fn backup_name(target: &Path) -> PathBuf {
    let id = unique_id();
    let name = target.file_name().and_then(|n| n.to_str()).unwrap_or("");
    // A longer name would pass the file system's limit.
    if name.is_empty() || name.len() > 180 {
        return target.with_file_name(format!("{TEMP_PREFIX}{id}"));
    }
    target.with_file_name(format!("{TEMP_PREFIX}{OLD}{id}~{name}"))
}

const OLD: &str = "old-";

/// Puts back files that a replacement moved aside and never replaced: Windows
/// does it in two steps, between which the program or the computer can stop, or
/// another program can take hold of the file. A copy left beside a file that
/// is there is kept as a plain temporary file, which is never put back: it may
/// be another program's version, and the file may be deleted later. Call only while nothing is writing below `root`.
pub fn restore_interrupted(root: &Path) {
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                if entry.file_name() != ".git" {
                    stack.push(entry.path());
                }
                continue;
            }
            let name = entry.file_name();
            let target = name
                .to_str()
                .and_then(|n| n.strip_prefix(TEMP_PREFIX)?.strip_prefix(OLD))
                .and_then(|n| n.split_once('~'))
                .map(|(_, target)| dir.join(target));
            let Some(target) = target.filter(|_| kind.is_file()) else {
                continue;
            };
            // Nothing here fails loudly: the copy stays for the next time.
            if target.symlink_metadata().is_ok() {
                let _ = std::fs::rename(
                    entry.path(),
                    dir.join(format!("{TEMP_PREFIX}{}", unique_id())),
                );
            } else {
                let _ = create(&entry.path(), &target);
            }
        }
    }
}

/// A name next to `target` for a version that must not be thrown away.
fn beside(target: &Path) -> PathBuf {
    let mut name = target.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".recovered-{}", unique_id()));
    target.with_file_name(name)
}

#[cfg(unix)]
mod sys {
    use super::*;
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt as _;

    fn c(path: &Path) -> io::Result<CString> {
        Ok(CString::new(path.as_os_str().as_bytes())?)
    }

    /// Swaps the two files and says where the one from `target` went.
    pub fn exchange(temp: &Path, target: &Path) -> io::Result<PathBuf> {
        let (a, b) = (c(temp)?, c(target)?);
        #[cfg(any(target_os = "linux", target_os = "android"))]
        // SAFETY: both are NUL-terminated strings that outlive the call.
        let status = unsafe {
            libc::syscall(
                libc::SYS_renameat2,
                libc::AT_FDCWD,
                a.as_ptr(),
                libc::AT_FDCWD,
                b.as_ptr(),
                libc::RENAME_EXCHANGE,
            )
        };
        #[cfg(target_vendor = "apple")]
        // SAFETY: as above.
        let status = unsafe { libc::renamex_np(a.as_ptr(), b.as_ptr(), libc::RENAME_SWAP) };
        #[cfg(not(any(target_os = "linux", target_os = "android", target_vendor = "apple")))]
        let status = {
            let _ = (a, b);
            -1
        };
        if status == 0 {
            Ok(temp.to_path_buf())
        } else {
            Err(io::Error::last_os_error())
        }
    }

    pub fn rename_new(temp: &Path, target: &Path) -> io::Result<()> {
        std::fs::hard_link(temp, target)?;
        let _ = std::fs::remove_file(temp);
        Ok(())
    }
}

#[cfg(windows)]
mod sys {
    use super::*;
    use std::os::windows::ffi::OsStrExt as _;
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, ReplaceFileW};

    /// `ReplaceFileW` moved the old file to the backup name but not ours in.
    const UNABLE_TO_MOVE_REPLACEMENT_2: i32 = 1177;

    fn wide(path: &Path) -> Vec<u16> {
        path.as_os_str().encode_wide().chain([0]).collect()
    }

    /// Replaces `target` with `temp` and says where the old file went.
    pub fn exchange(temp: &Path, target: &Path) -> io::Result<PathBuf> {
        let backup = backup_name(target);
        let (t, r, b) = (wide(target), wide(temp), wide(&backup));
        let done = crate::retry::on_busy(|| {
            // SAFETY: NUL-terminated strings that outlive the call.
            let ok = unsafe {
                ReplaceFileW(
                    t.as_ptr(),
                    r.as_ptr(),
                    b.as_ptr(),
                    0,
                    std::ptr::null(),
                    std::ptr::null(),
                )
            };
            if ok != 0 {
                return Ok(());
            }
            let error = io::Error::last_os_error();
            if error.raw_os_error() == Some(UNABLE_TO_MOVE_REPLACEMENT_2) {
                // The file is away now; a copy will do if it cannot be moved.
                if crate::retry::rename(&backup, target).is_err() {
                    let _ = std::fs::copy(&backup, target);
                }
            }
            Err(error)
        });
        done.map(|()| backup)
    }

    pub fn rename_new(temp: &Path, target: &Path) -> io::Result<()> {
        let (from, to) = (wide(temp), wide(target));
        // SAFETY: as above. Without flags an existing target is refused.
        if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) } != 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }
}

#[cfg(test)]
mod restore_tests {
    use super::*;

    #[test]
    fn a_file_moved_aside_and_not_replaced_comes_back() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir(root.join("chapters")).unwrap();
        let gone = root.join("chapters/a~b.tex");
        std::fs::write(backup_name(&gone), "kept").unwrap();
        let present = root.join("main.tex");
        std::fs::write(&present, "new").unwrap();
        let stale = backup_name(&present);
        std::fs::write(&stale, "old").unwrap();

        restore_interrupted(root);
        assert_eq!(std::fs::read_to_string(&gone).unwrap(), "kept");
        assert_eq!(std::fs::read_to_string(&present).unwrap(), "new");
        assert!(!stale.exists());
        assert_eq!(std::fs::read_dir(root.join("chapters")).unwrap().count(), 1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// Saves as many editors do: a new file renamed over the old one.
    fn save_by_rename(path: &Path, text: &str) {
        let other = path.with_extension("other");
        fs::write(&other, text).unwrap();
        fs::rename(other, path).unwrap();
    }

    fn holds(text: &'static str) -> impl Fn(&Path) -> io::Result<bool> {
        move |path| Ok(fs::read(path)? == text.as_bytes())
    }

    fn attempt(
        expected: Option<&'static str>,
        before: &str,
        meanwhile: impl Fn(&Path),
    ) -> (bool, String, usize) {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("main.tex");
        if !before.is_empty() {
            fs::write(&target, before).unwrap();
        }
        let temp = dir.path().join("temp");
        fs::write(&temp, "ours").unwrap();
        let matches = expected.map(holds);
        let done = replace_if(
            &temp,
            &target,
            matches.as_ref().map(|m| m as Matches),
            &|| meanwhile(&target),
        )
        .unwrap();
        let files = fs::read_dir(dir.path()).unwrap().count();
        (done, fs::read_to_string(&target).unwrap(), files)
    }

    #[test]
    fn a_change_after_the_last_check_is_not_overwritten() {
        let done = attempt(Some("old"), "old", |_| {});
        assert_eq!(done, (true, "ours".into(), 1));
        let changed = attempt(Some("old"), "newer", |_| {});
        assert_eq!(changed, (false, "newer".into(), 1));
        // Only an exchange can save a version written after the last check.
        if cfg!(any(target_os = "linux", target_vendor = "apple", windows)) {
            let renamed = attempt(Some("old"), "old", |t| save_by_rename(t, "theirs"));
            assert_eq!(renamed, (false, "theirs".into(), 1));
            let written = attempt(Some("old"), "old", |t| fs::write(t, "theirs").unwrap());
            assert_eq!(written, (false, "theirs".into(), 1));
        }
        let created = attempt(None, "", |t| fs::write(t, "theirs").unwrap());
        assert_eq!(created, (false, "theirs".into(), 1));
        assert_eq!(attempt(None, "", |_| {}), (true, "ours".into(), 1));
    }
}
