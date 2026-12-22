#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use litcius_core::{Code, Core, CoreError, CoreEvent, CoreOptions};
use serde_json::Value;
use std::sync::Arc;
use tauri::{Emitter, Manager, RunEvent, State};

#[tauri::command]
async fn rpc(
    core: State<'_, Arc<Core>>,
    name: String,
    args: Option<Value>,
) -> Result<Value, CoreError> {
    let core = core.inner().clone();
    let args = args.unwrap_or_else(|| Value::Object(Default::default()));
    tauri::async_runtime::spawn_blocking(move || core.dispatch(&name, args))
        .await
        .map_err(|e| CoreError::new(Code::Io, format!("operation failed: {e}")))?
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let sink = move |event: CoreEvent| {
                let _ = handle.emit(event.name(), event.payload());
            };
            app.manage(Arc::new(Core::new(CoreOptions::default(), Arc::new(sink))));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![rpc])
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|handle, event| {
            if let RunEvent::Exit = event {
                if let Some(core) = handle.try_state::<Arc<Core>>() {
                    core.shutdown();
                }
            }
        }),
        Err(e) => {
            eprintln!("Litcius TeX could not start: {e}");
            std::process::exit(1);
        }
    }
}
