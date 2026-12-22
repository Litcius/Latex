//! The two desktop applications confine their pages alike.
use std::path::Path;

fn config(rel: &str) -> serde_json::Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(rel);
    serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
}

#[test]
fn both_applications_have_the_same_security_settings_and_their_own_identity() {
    let tex = config("src-tauri/tauri.conf.json");
    let data = config("apps/data-analysis/src-tauri/tauri.conf.json");
    assert_eq!(tex["app"]["security"], data["app"]["security"]);
    assert_ne!(tex["identifier"], data["identifier"]);
    assert_ne!(tex["mainBinaryName"], data["mainBinaryName"]);
    assert_eq!(
        config("src-tauri/capabilities/default.json")["permissions"],
        config("apps/data-analysis/src-tauri/capabilities/default.json")["permissions"]
    );
}
