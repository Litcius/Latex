//! What the Litcius desktop applications share between their backends and
//! their windows.

mod external;
#[cfg(feature = "tauri")]
mod install;
mod once;
pub mod qa;
mod update;

pub use external::external_url;
pub use once::Once;
pub use update::{AppKind, Checker, Failure, Update};

#[cfg(feature = "tauri")]
pub mod commands {
    pub use crate::install::*;
    pub use crate::qa::commands::*;

    /// Opens a link in the system browser or mail program. The webview has no
    /// other way to do so: no permission of the opener plugin is granted.
    #[tauri::command]
    pub async fn open_external(url: String) -> Result<(), serde_json::Value> {
        let failed =
            |code: &str, message: String| serde_json::json!({ "code": code, "message": message });
        let Some(url) = crate::external_url(&url) else {
            return Err(failed("invalidInput", crate::external::REFUSED.into()));
        };
        let cannot = |e: String| failed("io", format!("cannot open the link: {e}"));
        tauri::async_runtime::spawn_blocking(move || {
            tauri_plugin_opener::open_url(url, None::<&str>)
        })
        .await
        .map_err(|e| cannot(e.to_string()))?
        .map_err(|e| cannot(e.to_string()))
    }
}
