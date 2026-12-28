#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use litcius_app::{App, AppOptions, CLOSE_WAIT};
use litcius_core::{Code, CoreError, CoreOptions};
use litcius_shell::commands::Updates;
use litcius_shell::AppKind;
use serde_json::Value;
use std::sync::Arc;
use tauri::{Emitter, Manager, RunEvent, State};

#[tauri::command]
async fn rpc(
    app: State<'_, Arc<App>>,
    name: String,
    args: Option<Value>,
    request_id: Option<String>,
) -> Result<Value, CoreError> {
    let app = app.inner().clone();
    let args = args.unwrap_or_else(|| Value::Object(Default::default()));
    tauri::async_runtime::spawn_blocking(move || {
        app.dispatch_once(request_id.as_deref(), &name, args)
    })
    .await
    .map_err(|e| CoreError::new(Code::Io, format!("operation failed: {e}")))?
}

/// The desktop suite's fake GitHub on this computer. Only loopback addresses
/// are accepted, and the feature is never part of a released build.
#[cfg(feature = "mock-github")]
fn use_mock_github(options: &mut AppOptions) {
    let var = |name| std::env::var(name).ok();
    options.github = var("LITCIUS_TEST_GITHUB_API").zip(var("LITCIUS_TEST_GITHUB_GIT"));
    // A stored real token is never offered to anything but GitHub.
    options.tokens = Box::new(litcius_app::KeyringStore::for_tests());
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            let sink = move |name: &'static str, payload: Value| {
                let _ = handle.emit(name, payload);
            };
            #[allow(unused_mut)]
            let mut options = AppOptions::new(CoreOptions::default());
            #[cfg(feature = "mock-github")]
            use_mock_github(&mut options);
            let backend = Arc::new(App::new(options, Arc::new(sink))?);
            app.manage(backend.clone());
            // A status file left by a run that did not end normally.
            litcius_shell::commands::qa_remove(app.handle());
            let version = app.package_info().version.to_string();
            app.manage(Updates::new(AppKind::Tex, &version, move || {
                backend.shutdown(CLOSE_WAIT)
            }));
            #[cfg(all(feature = "webview-console", target_os = "linux"))]
            if let Some(window) = app.get_webview_window("main") {
                use webkit2gtk::{SettingsExt, WebViewExt};
                window.with_webview(|webview| {
                    if let Some(settings) = webview.inner().settings() {
                        settings.set_enable_write_console_messages_to_stdout(true);
                    }
                })?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            rpc,
            litcius_shell::commands::qa_write,
            litcius_shell::commands::qa_clear,
            litcius_shell::commands::open_external,
            litcius_shell::commands::update_check,
            litcius_shell::commands::update_installable,
            litcius_shell::commands::update_download,
            litcius_shell::commands::update_cancel,
            litcius_shell::commands::update_apply
        ])
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|handle, event| {
            if let RunEvent::Exit = event {
                litcius_shell::commands::qa_remove(handle);
                // Kills compilers and sends pending commits.
                if let Some(app) = handle.try_state::<Arc<App>>() {
                    app.shutdown(CLOSE_WAIT);
                }
            }
        }),
        Err(e) => {
            eprintln!("Litcius TeX could not start: {e}");
            std::process::exit(1);
        }
    }
}
