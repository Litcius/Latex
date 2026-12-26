#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use litcius_analysis::{Analysis, Error, Runtime, READ_ONLY};
use litcius_shell::commands::Updates;
use litcius_shell::{AppKind, Once};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Emitter, Manager, RunEvent, State};

struct Backend {
    analysis: Analysis,
    once: Once<Error>,
}

#[tauri::command]
async fn rpc(
    backend: State<'_, Arc<Backend>>,
    name: String,
    args: Option<Value>,
    request_id: Option<String>,
) -> Result<Value, Error> {
    let backend = backend.inner().clone();
    let args = args.unwrap_or_else(|| Value::Object(Default::default()));
    tauri::async_runtime::spawn_blocking(move || {
        let work = || backend.analysis.dispatch(&name, args);
        match request_id.as_deref() {
            Some(id) => backend.once.run(id, &name, work),
            None => work(),
        }
    })
    .await
    .map_err(|e| Error::failed(format!("operation failed: {e}")))?
}

/// The worker sources shipped with the application, for a chosen interpreter.
fn worker_dir(resources: Option<&PathBuf>) -> PathBuf {
    let shipped = resources.map(|r| r.join("worker"));
    match shipped {
        Some(dir) if dir.join("litcius_worker").is_dir() => dir,
        // A development build runs from the repository.
        _ if cfg!(debug_assertions) => {
            PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../../worker"))
        }
        other => other.unwrap_or_default(),
    }
}

/// `--check-runtime`, for testing an installed application: starts the worker
/// the way the application does and prints what answered. Succeeds only if it
/// was the bundled one.
fn check_runtime(analysis: &Analysis) -> ! {
    let found = analysis.dispatch("analysisRuntime", serde_json::json!({}));
    analysis.shutdown();
    let ok = matches!(&found, Ok(v) if v["available"] == true && v["source"] == "bundled");
    match found {
        Ok(v) => println!("{v}"),
        Err(e) => println!("{}", serde_json::to_string(&e).unwrap_or_default()),
    }
    std::process::exit(i32::from(!ok));
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            let events = move |name: &'static str, payload: Value| {
                let _ = handle.emit(name, payload);
            };
            let resources = app.path().resource_dir().ok();
            let mut runtime = Runtime::new(worker_dir(resources.as_ref()));
            runtime.bundled = resources.map(|r| r.join("python"));
            if cfg!(debug_assertions) {
                runtime.python = std::env::var_os("LITCIUS_PYTHON").map(PathBuf::from);
            }
            let analysis =
                Analysis::new(runtime, Arc::new(events)).with_data_dir(app.path().app_data_dir()?);
            if std::env::args_os().any(|a| a == "--check-runtime") {
                check_runtime(&analysis);
            }
            let backend = Arc::new(Backend {
                analysis,
                once: Once::new(&READ_ONLY, || {
                    Error::failed("operation failed unexpectedly")
                }),
            });
            app.manage(backend.clone());
            let version = app.package_info().version.to_string();
            app.manage(Updates::new(AppKind::DataAnalysis, &version, move || {
                backend.analysis.shutdown()
            }));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            rpc,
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
                if let Some(backend) = handle.try_state::<Arc<Backend>>() {
                    backend.analysis.shutdown();
                }
            }
        }),
        Err(e) => {
            eprintln!("Litcius Data Analysis could not start: {e}");
            std::process::exit(1);
        }
    }
}
