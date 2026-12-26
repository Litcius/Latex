//! The commands behind "check", "Update now" and "Cancel". Only a package whose
//! signature matches the committed public key, made for this application and
//! the offered version, is ever installed. The plugin verifies the signature
//! and the signed version; the file name under the signature names the
//! application.

use std::sync::{Arc, Mutex, MutexGuard};

use base64::Engine;
use semver::Version;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_updater::{Update as Package, UpdaterExt};

use crate::{AppKind, Checker, Failure, Update};

/// Empty until the project has a key; then the apps only link to the download page.
const PUBLIC_KEY: &str = include_str!("../update-key.pub");

type Hook = Arc<dyn Fn() + Send + Sync>;

pub struct Updates {
    checker: Option<Checker>,
    key: String,
    /// The verified download, waiting for the window to have saved its work.
    ready: Mutex<Option<(Package, Vec<u8>)>>,
    running: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    /// Run before the Windows installer ends this process.
    before_exit: Hook,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

impl Updates {
    /// `version` is the running application's, from its Tauri configuration.
    pub fn new(
        app: AppKind,
        version: &str,
        before_exit: impl Fn() + Send + Sync + 'static,
    ) -> Self {
        #[cfg(not(feature = "test-updater"))]
        let (checker, key) = (Checker::for_desktop(app, version), PUBLIC_KEY.to_owned());
        // Test builds only: a server on this computer and a throwaway key.
        #[cfg(feature = "test-updater")]
        let (checker, key) = (
            std::env::var("LITCIUS_TEST_UPDATE_API")
                .ok()
                .and_then(|base| Checker::local(&base, app, version)),
            std::env::var("LITCIUS_TEST_UPDATE_KEY").unwrap_or_else(|_| PUBLIC_KEY.to_owned()),
        );
        Self {
            checker,
            key: key.trim().to_owned(),
            ready: Mutex::default(),
            running: Mutex::default(),
            before_exit: Arc::new(before_exit),
        }
    }
}

fn failed(reason: &str, message: impl std::fmt::Display) -> Value {
    json!({ "code": "io", "message": message.to_string(), "detail": { "reason": reason } })
}

fn off() -> Value {
    failed(Failure::Off.reason(), Failure::Off.message())
}

/// A newer release, if there is one. Asks GitHub; downloads nothing.
#[tauri::command]
pub async fn update_check(updates: State<'_, Updates>) -> Result<Option<Update>, Value> {
    let failed = |f: Failure| failed(f.reason(), f.message());
    let checker = updates.checker.clone().ok_or_else(off)?;
    tauri::async_runtime::spawn_blocking(move || checker.check())
        .await
        .map_err(|_| failed(Failure::Offline))?
        .map_err(failed)
}

/// Whether this installation can replace itself.
#[tauri::command]
pub fn update_installable<R: Runtime>(app: AppHandle<R>, updates: State<'_, Updates>) -> bool {
    updates.checker.is_some() && !updates.key.is_empty() && replaceable(&app)
}

fn writable(path: &std::path::Path) -> bool {
    // Creating a file is the only answer that holds on every file system.
    let probe = path.join(format!(".litcius-update-{}", std::process::id()));
    let made = std::fs::File::create_new(&probe).is_ok();
    if made {
        let _ = std::fs::remove_file(probe);
    }
    made
}

#[cfg_attr(not(target_os = "linux"), allow(unused_variables))]
fn replaceable<R: Runtime>(app: &AppHandle<R>) -> bool {
    use tauri::utils::{config::BundleType, platform::bundle_type};
    match bundle_type() {
        // The system asks for an administrator's password.
        Some(BundleType::Deb) => cfg!(target_os = "linux"),
        Some(BundleType::Nsis) => cfg!(windows),
        #[cfg(target_os = "linux")]
        Some(BundleType::AppImage) => app
            .env()
            .appimage
            .as_deref()
            .and_then(|file| std::path::Path::new(file).parent())
            .is_some_and(writable),
        // `Contents/MacOS/x` inside the bundle that is replaced.
        _ if cfg!(target_os = "macos") => std::env::current_exe()
            .ok()
            .and_then(|exe| exe.ancestors().nth(4).map(writable))
            .unwrap_or(false),
        _ => false,
    }
}

/// The file name the signature was made for. Only to be trusted after the
/// signature, which covers it, has been verified.
fn signed_name(signature: &str) -> Option<String> {
    let text = base64::engine::general_purpose::STANDARD
        .decode(signature.trim())
        .ok()?;
    let text = String::from_utf8(text).ok()?;
    let comment = text
        .lines()
        .find_map(|l| l.strip_prefix("trusted comment: "))?;
    comment
        .split('\t')
        .find_map(|field| field.strip_prefix("file:"))
        .map(str::to_owned)
}

fn for_app(signature: &str, app: AppKind) -> bool {
    signed_name(signature).is_some_and(|name| {
        let name = name.replace(' ', ".").to_ascii_lowercase();
        app.products()
            .iter()
            .any(|p| name.starts_with(&format!("{p}_")))
    })
}

async fn fetch<R: Runtime>(
    app: AppHandle<R>,
    version: Version,
) -> Result<(Package, Vec<u8>), Value> {
    let updates = app.state::<Updates>();
    let checker = updates.checker.clone().ok_or_else(off)?;
    if version.cmp_precedence(&checker.current).is_le() {
        return Err(failed("invalid", "that is not a newer version"));
    }
    let files = checker.files(&version);
    let manifest = format!("{files}{}", checker.app.manifest());
    let hook = updates.before_exit.clone();
    let handle = app.clone();
    let offered = version.clone();
    let mut builder = app
        .updater_builder()
        .pubkey(updates.key.clone())
        .endpoints(vec![manifest.parse().map_err(|e| failed("reply", e))?])
        .map_err(|e| failed("reply", e))?
        .version_comparator(move |_, release| release.version == offered)
        .on_before_exit(move || {
            hook();
            handle.cleanup_before_exit();
        });
    if checker.is_local() {
        builder = builder.no_proxy();
    }
    let package = builder
        .build()
        .map_err(|e| failed("install", e))?
        .check()
        .await
        .map_err(|e| failed("unsigned", e))?
        .ok_or_else(|| failed("unsigned", "the release announces another version"))?;
    if !package.download_url.as_str().starts_with(&files) {
        return Err(failed(
            "signature",
            "the package is not part of the release",
        ));
    }
    let (mut received, mut shown) = (0u64, u64::MAX);
    let events = app.clone();
    let bytes = package
        .download(
            move |chunk, total| {
                received += chunk as u64;
                // Not one event for every chunk of a large file.
                let step = match total {
                    Some(total) if total > 0 => received * 100 / total,
                    _ => received >> 20,
                };
                if step != shown {
                    shown = step;
                    let _ = events.emit(
                        "updateProgress",
                        json!({ "received": received, "total": total }),
                    );
                }
            },
            || {},
        )
        .await
        .map_err(|e| match e {
            tauri_plugin_updater::Error::Reqwest(_) | tauri_plugin_updater::Error::Network(_) => {
                failed("offline", e)
            }
            e => failed("signature", e),
        })?;
    if !for_app(&package.signature, checker.app) {
        return Err(failed(
            "signature",
            "the package is signed for another application",
        ));
    }
    Ok((package, bytes))
}

/// Downloads and verifies release `version`; nothing is installed yet.
#[tauri::command]
pub async fn update_download<R: Runtime>(
    app: AppHandle<R>,
    updates: State<'_, Updates>,
    version: String,
) -> Result<(), Value> {
    let version = Version::parse(&version).map_err(|e| failed("invalid", e))?;
    let (send, receive) = tokio::sync::oneshot::channel();
    {
        let mut running = lock(&updates.running);
        if let Some(previous) = running.take() {
            previous.abort();
        }
        *lock(&updates.ready) = None;
        *running = Some(tauri::async_runtime::spawn(async move {
            let _ = send.send(fetch(app, version).await);
        }));
    }
    // An aborted task drops the sender.
    let done = receive
        .await
        .map_err(|_| failed("cancelled", "the download was cancelled"))??;
    *lock(&updates.ready) = Some(done);
    Ok(())
}

#[tauri::command]
pub fn update_cancel(updates: State<'_, Updates>) {
    if let Some(task) = lock(&updates.running).take() {
        task.abort();
    }
}

/// Installs what [`update_download`] verified and starts the new version. The
/// window calls it only after it has saved everything.
#[tauri::command]
pub async fn update_apply<R: Runtime>(
    app: AppHandle<R>,
    updates: State<'_, Updates>,
) -> Result<(), Value> {
    let (package, bytes) = lock(&updates.ready)
        .take()
        .ok_or_else(|| failed("invalid", "nothing has been downloaded"))?;
    tauri::async_runtime::spawn_blocking(move || package.install(bytes))
        .await
        .map_err(|e| failed("install", e))?
        .map_err(|e| failed("install", e))?;
    // Windows has ended the process by now.
    app.request_restart();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn signature(comment: &str) -> String {
        base64::engine::general_purpose::STANDARD.encode(format!(
            "untrusted comment: x\nRUQ=\ntrusted comment: {comment}\nsig\n"
        ))
    }

    #[test]
    fn a_package_belongs_to_the_application_named_under_its_signature() {
        let tex = signature("timestamp:1\tfile:Litcius TeX_1.0.0_x64-setup.exe\tversion:1.0.0");
        assert!(for_app(&tex, AppKind::Tex));
        assert!(!for_app(&tex, AppKind::DataAnalysis));
        let analysis = signature(
            "timestamp:1\tfile:litcius-data-analysis_1.0.0_amd64.AppImage\tversion:1.0.0",
        );
        assert!(for_app(&analysis, AppKind::DataAnalysis));
        assert!(!for_app(&analysis, AppKind::Tex));
        assert!(!for_app(&signature("timestamp:1"), AppKind::Tex));
        assert!(!for_app("not base64 !", AppKind::Tex));
    }
}
