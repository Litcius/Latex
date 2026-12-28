//! The QA status file (docs/qa-interface.ko.md). Only ever written: nothing is
//! read from it, and the frontend does not choose where it is.

use serde_json::Value;
use std::io::{self, Write};
use std::path::Path;
use std::time::Duration;

const FILE: &str = "status.json";
const PARTIAL: &str = "status.json.tmp";
/// Larger than any real status; anything above is refused.
pub const MAX_BYTES: usize = 2 * 1024 * 1024;

/// Puts `status` in `dir`, with the application's own version and process id.
/// A reader never sees half a file.
pub fn write(dir: &Path, mut status: Value, version: &str) -> io::Result<()> {
    let app = status
        .get_mut("app")
        .and_then(Value::as_object_mut)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "not a QA status"))?;
    app.insert("version".into(), version.into());
    app.insert("pid".into(), std::process::id().into());
    let bytes = serde_json::to_vec(&status)?;
    if bytes.len() > MAX_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "the QA status is too large",
        ));
    }

    let mut folder = std::fs::DirBuilder::new();
    folder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut folder, 0o700);
    folder.create(dir)?;
    let partial = dir.join(PARTIAL);
    // Made anew each time, so that its permissions are the ones set here.
    let _ = std::fs::remove_file(&partial);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(&partial)?.write_all(&bytes)?;

    // On Windows a reader that has the file open stops the rename for a moment.
    for _ in 0..5 {
        if std::fs::rename(&partial, dir.join(FILE)).is_ok() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    // The old status stays; the next one is due soon.
    std::fs::remove_file(&partial)
}

/// Removes the status, if there is one.
pub fn clear(dir: &Path) {
    for name in [FILE, PARTIAL] {
        let _ = std::fs::remove_file(dir.join(name));
    }
}

#[cfg(feature = "tauri")]
pub(crate) mod commands {
    use super::*;
    use std::path::PathBuf;
    use std::sync::Mutex;
    use tauri::{AppHandle, Manager, Runtime};

    /// Writes and removals do not overlap.
    static FILES: Mutex<()> = Mutex::new(());

    fn folder<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
        app.path().app_data_dir().ok().map(|dir| dir.join("qa"))
    }

    pub fn qa_remove<R: Runtime>(app: &AppHandle<R>) {
        if let Some(dir) = folder(app) {
            let _one = FILES.lock().unwrap_or_else(|e| e.into_inner());
            clear(&dir);
        }
    }

    #[tauri::command]
    pub async fn qa_write<R: Runtime>(app: AppHandle<R>, status: Value) -> Result<(), String> {
        let dir = folder(&app).ok_or("no data folder")?;
        let version = app.package_info().version.to_string();
        tauri::async_runtime::spawn_blocking(move || {
            let _one = FILES.lock().unwrap_or_else(|e| e.into_inner());
            write(&dir, status, &version).map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }

    #[tauri::command]
    pub async fn qa_clear<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
        tauri::async_runtime::spawn_blocking(move || qa_remove(&app))
            .await
            .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn writes_replaces_clears_and_caps_the_size() {
        let temp = std::env::temp_dir().join(format!("litcius-qa-{}", std::process::id()));
        let dir = temp.join("qa");
        let read = || -> Value {
            serde_json::from_slice(&std::fs::read(dir.join(FILE)).unwrap()).unwrap()
        };
        let status =
            |n: u32| json!({ "sequence": n, "app": { "name": "Litcius TeX", "language": "ko" } });

        write(&dir, status(1), "1.0.0").unwrap();
        write(&dir, status(2), "1.0.0").unwrap();
        let found = read();
        assert_eq!(found["sequence"], 2);
        assert_eq!(found["app"]["name"], "Litcius TeX");
        assert_eq!(found["app"]["language"], "ko");
        assert_eq!(found["app"]["pid"], std::process::id());
        assert!(!dir.join(PARTIAL).exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!((mode(&dir), mode(&dir.join(FILE))), (0o700, 0o600));
        }

        let large = json!({ "app": {}, "x": "x".repeat(MAX_BYTES) });
        assert!(write(&dir, large, "1").is_err());
        assert!(write(&dir, json!([1]), "1").is_err());
        assert_eq!(read()["sequence"], 2);

        clear(&dir);
        assert!(!dir.join(FILE).exists());
        clear(&dir);
        std::fs::remove_dir_all(temp).unwrap();
    }
}
