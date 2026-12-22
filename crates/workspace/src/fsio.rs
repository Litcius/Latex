//! Bounded reads, hashing, atomic replacement and file locks.
use crate::error::{Code, Error, Result};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{File, Metadata, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

pub(crate) const TEMP_PREFIX: &str = ".litcius-tmp-";

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// `sha256:<hex>` of a byte string.
pub fn hash_bytes(bytes: &[u8]) -> String {
    format!("sha256:{}", hex(&Sha256::digest(bytes)))
}

fn open_regular(path: &Path) -> Result<File> {
    // Checked before opening: opening a FIFO would block.
    if !std::fs::metadata(path)?.is_file() {
        return Err(Error::path(format!("{path:?} is not a regular file")));
    }
    Ok(busy_retry(|| File::open(path))?)
}

pub(crate) fn hash_file(path: &Path) -> Result<String> {
    let mut file = open_regular(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0; 1 << 16];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            return Ok(format!("sha256:{}", hex(&hasher.finalize())));
        }
        hasher.update(&buf[..n]);
    }
}

/// `None` if the file does not exist.
pub(crate) fn hash_if_present(path: &Path) -> Result<Option<String>> {
    match hash_file(path) {
        Ok(h) => Ok(Some(h)),
        Err(e) if e.code == Code::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

pub(crate) fn read_limited(path: &Path, max: u64) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    open_regular(path)?.take(max + 1).read_to_end(&mut out)?;
    if out.len() as u64 > max {
        return Err(Error::input(format!("{path:?} is larger than {max} bytes")));
    }
    Ok(out)
}

/// Windows refuses to open or replace a file that a scanner, editor or sync
/// client holds; such holds are short.
pub(crate) fn busy_retry<T>(mut op: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    let end = Instant::now() + Duration::from_secs(2);
    let mut pause = Duration::from_millis(5);
    loop {
        match op() {
            Err(e)
                if cfg!(windows)
                    && matches!(e.raw_os_error(), Some(5 | 32 | 33 | 1224))
                    && Instant::now() < end =>
            {
                std::thread::sleep(pause);
                pause = (pause * 2).min(Duration::from_millis(100));
            }
            other => return other,
        }
    }
}

/// Makes a rename or removal durable. Windows has no directory handle to flush.
pub(crate) fn sync_dir(dir: &Path) {
    #[cfg(unix)]
    if let Ok(d) = File::open(dir) {
        let _ = d.sync_all();
    }
    #[cfg(not(unix))]
    let _ = dir;
}

pub(crate) fn unique_id() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    format!(
        "{:024x}-{:x}-{:x}",
        nanos,
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    )
}

pub(crate) fn instant(text: &str) -> Option<time::OffsetDateTime> {
    time::OffsetDateTime::parse(text, &time::format_description::well_known::Rfc3339).ok()
}

pub(crate) fn now() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

/// Replaces `path` with `source`'s bytes through `temp` in the same directory,
/// keeping the permissions of the replaced file.
pub(crate) fn replace_via(temp: &Path, path: &Path, source: &mut dyn Read) -> Result<()> {
    let write = |source: &mut dyn Read| -> std::io::Result<()> {
        let _ = std::fs::remove_file(temp);
        let mut file = OpenOptions::new().write(true).create_new(true).open(temp)?;
        std::io::copy(source, &mut file)?;
        if let Ok(meta) = std::fs::metadata(path) {
            file.set_permissions(meta.permissions())?;
        }
        file.sync_all()?;
        drop(file);
        busy_retry(|| std::fs::rename(temp, path))
    };
    write(source).map_err(|e| {
        let _ = std::fs::remove_file(temp);
        Error::from(e)
    })?;
    if let Some(dir) = path.parent() {
        sync_dir(dir);
    }
    Ok(())
}

pub(crate) fn atomic_write(path: &Path, mut bytes: &[u8]) -> Result<()> {
    let dir = path.parent().ok_or_else(|| Error::path("no parent"))?;
    let temp = dir.join(format!("{TEMP_PREFIX}{}", unique_id()));
    replace_via(&temp, path, &mut bytes)
}

pub(crate) fn copy_durable(from: &Path, to: &Path) -> Result<()> {
    let mut source = open_regular(from)?;
    let mut file = OpenOptions::new().write(true).create_new(true).open(to)?;
    std::io::copy(&mut source, &mut file)?;
    file.sync_all()?;
    Ok(())
}

pub(crate) fn write_durable(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut file = File::create(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}

/// An OS advisory lock, released on drop or process death.
pub(crate) struct Lock(#[allow(dead_code)] File);

pub(crate) fn lock(path: &Path, patience: Duration) -> Result<Lock> {
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)?;
    let end = Instant::now() + patience;
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(Lock(file)),
            Err(std::fs::TryLockError::Error(e)) => return Err(e.into()),
            Err(std::fs::TryLockError::WouldBlock) if Instant::now() < end => {
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(std::fs::TryLockError::WouldBlock) => {
                return Err(Error::new(Code::Busy, format!("{path:?} is locked")))
            }
        }
    }
}

/// Whether someone holds the lock exclusively.
pub(crate) fn is_locked(path: &Path) -> bool {
    let Ok(file) = File::open(path) else {
        return false;
    };
    matches!(
        file.try_lock_shared(),
        Err(std::fs::TryLockError::WouldBlock)
    )
}

#[derive(PartialEq, Eq, Clone, Copy)]
struct Stamp {
    len: u64,
    modified: Option<SystemTime>,
    // Catches edits that restore the modification time.
    identity: (u64, i64, i64),
}

fn stamp(meta: &Metadata) -> Stamp {
    #[cfg(unix)]
    let identity = {
        use std::os::unix::fs::MetadataExt as _;
        (meta.ino(), meta.ctime(), meta.ctime_nsec())
    };
    #[cfg(windows)]
    let identity = {
        use std::os::windows::fs::MetadataExt as _;
        (meta.creation_time(), 0, 0)
    };
    #[cfg(not(any(unix, windows)))]
    let identity = (0, 0, 0);
    Stamp {
        len: meta.len(),
        modified: meta.modified().ok(),
        identity,
    }
}

/// Coarsest time stamp of a supported file system (FAT: two seconds).
const RACY: Duration = Duration::from_secs(3);

/// Skips rehashing unchanged files. An entry is used only if the file was last
/// modified well before it was hashed; otherwise a second edit within the same
/// time-stamp tick would go unnoticed.
#[derive(Default)]
pub(crate) struct HashCache(Mutex<HashMap<PathBuf, (Stamp, String)>>);

impl HashCache {
    pub(crate) fn hash(&self, path: &Path) -> Result<Option<String>> {
        let before = match std::fs::metadata(path) {
            Ok(m) if m.is_file() => stamp(&m),
            Ok(_) => return Err(Error::path(format!("{path:?} is not a regular file"))),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        if let Some((s, h)) = self.0.lock().unwrap_or_else(|e| e.into_inner()).get(path) {
            if *s == before {
                return Ok(Some(h.clone()));
            }
        }
        let started = SystemTime::now();
        let Some(hash) = hash_if_present(path)? else {
            return Ok(None);
        };
        let settled = before
            .modified
            .is_some_and(|m| started.duration_since(m).is_ok_and(|age| age > RACY));
        let mut cache = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if settled && std::fs::metadata(path).is_ok_and(|m| stamp(&m) == before) {
            cache.insert(path.to_path_buf(), (before, hash.clone()));
        } else {
            cache.remove(path);
        }
        Ok(Some(hash))
    }
}

/// A token for this computer, so a journal synced from another one is not replayed.
pub(crate) fn host_token() -> String {
    #[cfg(unix)]
    let name = {
        let mut buf = [0u8; 256];
        // SAFETY: the buffer is valid for the length passed.
        let rc = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len() - 1) };
        let end = buf.iter().position(|&b| b == 0).unwrap_or(0);
        if rc == 0 {
            String::from_utf8_lossy(&buf[..end]).into_owned()
        } else {
            String::new()
        }
    };
    #[cfg(not(unix))]
    let name = std::env::var("COMPUTERNAME").unwrap_or_default();
    hash_bytes(name.as_bytes())[7..23].to_string()
}
