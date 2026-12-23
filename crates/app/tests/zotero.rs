//! Against the fake: Zotero not running, access not allowed, and reading items.
use std::sync::Arc;

use litcius_app::{fake_zotero, App, AppOptions};
use litcius_core::CoreOptions;
use serde_json::json;

#[test]
fn states_search_and_items() {
    let fake = fake_zotero::start().unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let core = CoreOptions {
        data_dir: tmp.path().to_path_buf(),
        ..CoreOptions::default()
    };
    let mut options = AppOptions::new(core);
    options.zotero = Some(fake.url.clone());
    let app = App::new(options, Arc::new(|_: &'static str, _| {})).unwrap();
    let run = |name: &str, args| app.dispatch(name, args);
    let mode = |m: &str| fake.state.lock().unwrap().mode = m.into();

    for (given, state) in [
        ("off", "notRunning"),
        ("denied", "notAllowed"),
        ("ready", "ready"),
    ] {
        mode(given);
        assert_eq!(run("zoteroStatus", json!({})).unwrap()["state"], state);
    }
    let found = run("zoteroSearch", json!({ "query": "항력" })).unwrap();
    assert_eq!(found["items"][0]["itemKey"], "BBBB2222", "{found}");
    let wanted = json!({ "format": "biblatex", "items": [
        { "library": "user", "itemKey": "AAAA1111" }, { "library": "group:42", "itemKey": "ZZZZ9999" } ] });
    let items = run("zoteroItems", wanted).unwrap();
    assert_eq!(items["items"][0]["citationKey"], "kim2019lift");
    assert_eq!(items["missing"][0]["itemKey"], "ZZZZ9999");
    let hostile = json!({ "format": "bibtex", "items": [{ "library": "../x", "itemKey": "a&b" }] });
    assert!(run("zoteroItems", hostile).is_err());
}
