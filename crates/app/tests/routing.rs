//! Every contract operation must reach the service that implements it.
use litcius_app::{App, AppOptions, Token, TokenStore};
use litcius_core::{Core, CoreOptions};
use serde_json::{json, Value};
use std::sync::Arc;

const CORE: [&str; 41] = [
    "buildStandalone",
    "projectOpen",
    "projectCreate",
    "projectImportZip",
    "projectExportZip",
    "projectClose",
    "projectRecent",
    "projectSetConfig",
    "projectSetTrust",
    "fsTree",
    "fsReadText",
    "fsReadBinary",
    "fsWriteText",
    "fsWriteBinary",
    "fsCreateDir",
    "fsDelete",
    "fsDuplicate",
    "fsRename",
    "fsExtractZip",
    "searchProject",
    "snapshotCreate",
    "snapshotList",
    "snapshotReadFile",
    "snapshotFiles",
    "snapshotRestore",
    "recoverySave",
    "recoveryList",
    "recoveryDiscard",
    "toolchainDetect",
    "toolchainChoose",
    "buildReadAux",
    "reportSave",
    "buildRun",
    "buildCancel",
    "buildReadPdf",
    "buildExportPdf",
    "buildClean",
    "synctexForward",
    "synctexInverse",
    "layoutLines",
    "layoutMap",
];

struct NoTokens;

impl TokenStore for NoTokens {
    fn load(&self) -> Result<Option<Token>, String> {
        Ok(None)
    }
    fn save(&self, _: &Token) -> Result<(), String> {
        Ok(())
    }
    fn delete(&self) -> Result<(), String> {
        Ok(())
    }
}

fn options(data: &std::path::Path) -> CoreOptions {
    CoreOptions {
        data_dir: data.to_path_buf(),
        os_trash: false,
        ..Default::default()
    }
}

#[test]
fn operations_reach_their_service() {
    let dir = tempfile::tempdir().unwrap();
    let mut app_options = AppOptions::new(options(&dir.path().join("data")));
    app_options.tokens = Box::new(NoTokens);
    // Nothing listens on the discard port: no request can leave this computer.
    app_options.github = Some(("http://127.0.0.1:9".into(), "http://127.0.0.1:9/git".into()));
    let app = App::new(app_options, Arc::new(|_: &'static str, _: Value| {})).unwrap();
    let core = Core::new(options(&dir.path().join("core")), Arc::new(|_| {}));
    let message = |r: Result<Value, litcius_core::CoreError>| r.map_err(|e| e.message);

    // Without arguments the core answers "missing field ..." or a value.
    for name in CORE {
        let expected = message(core.dispatch(name, json!({})));
        let actual = message(app.dispatch(name, json!({})));
        if name != "toolchainDetect" && name != "toolchainChoose" && name != "projectRecent" {
            assert_eq!(actual, expected, "{name}");
        }
        assert!(
            !format!("{actual:?}").contains("unknown operation"),
            "{name}"
        );
    }

    let info = app
        .dispatch(
            "projectCreate",
            json!({ "parent": dir.path(), "name": "p", "template": "blank" }),
        )
        .unwrap();
    let id = &info["id"];
    for (name, args) in [
        (
            "synctexForward",
            json!({ "projectId": id, "path": "main.tex", "line": 1, "column": 1 }),
        ),
        (
            "synctexInverse",
            json!({ "projectId": id, "page": 1, "x": 1.0, "y": 1.0 }),
        ),
    ] {
        // Only the core can say that the project has not been built.
        let error = app.dispatch(name, args).unwrap_err();
        assert!(error.message.contains("SyncTeX"), "{name}: {error}");
    }

    // GitHub operations are all known to the sync service, not to the core.
    for name in litcius_github::OPERATIONS {
        let result = app.dispatch(name, json!({}));
        assert!(
            !format!("{result:?}").contains("unknown operation"),
            "{name}: {result:?}"
        );
        assert!(
            core.dispatch(name, json!({})).is_err(),
            "{name} is ambiguous"
        );
    }
    assert!(app.dispatch("syncNope", json!({})).is_err());
}
