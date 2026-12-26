//! The single mapping from contract operation names to [`Core`] methods.
use crate::{toolchain, BuildConfig, Core, CoreError, Encoding, Result};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

macro_rules! args {
    ($name:ident { $($field:ident : $type:ty),* }) => {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct $name { $($field: $type),* }
    };
}

args!(Root { root: String });
args!(Create {
    parent: String,
    name: String,
    template: String
});
args!(Import {
    zip_path: String,
    parent: String,
    name: String
});
args!(Dest {
    project_id: String,
    dest: String
});
args!(Id { project_id: String });
args!(Alone {
    project_id: String,
    source: String,
    name: String
});
args!(Snippet {
    project_id: String,
    snippet: String,
    document: Option<String>,
    slot: String
});
args!(TexDir { dir: Option<String> });
args!(SetConfig {
    project_id: String,
    config: BuildConfig
});
args!(Trust {
    project_id: String,
    trusted: bool
});
args!(AtPath {
    project_id: String,
    path: String
});
args!(WriteText { project_id: String, path: String, text: String, base_rev: Option<String>,
    encoding: Option<Encoding> });
args!(WriteBinary {
    project_id: String,
    path: String,
    base64: String,
    overwrite: bool
});
args!(Extract {
    project_id: String,
    path: String,
    dir: String
});
args!(Rename {
    project_id: String,
    from: String,
    to: String
});
args!(Search {
    project_id: String,
    query: String,
    regex: bool,
    case_sensitive: bool,
    whole_word: bool
});
args!(Label { project_id: String, label: Option<String> });
args!(SnapFile {
    project_id: String,
    id: String,
    path: String
});
args!(Report {
    dest: String,
    text: String
});
args!(Snap {
    project_id: String,
    id: String
});
args!(Recovery { project_id: String, path: String, text: String, base_rev: Option<String> });
args!(Run {
    project_id: String,
    root_document: Option<String>
});
args!(Spans {
    project_id: String,
    path: String,
    spans: Vec<(u32, u32)>
});
args!(Forward {
    project_id: String,
    path: String,
    line: u32
});
args!(Inverse {
    project_id: String,
    page: u32,
    x: f64,
    y: f64
});

fn parse<T: DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value)
        .map_err(|e| CoreError::invalid_input(format!("invalid arguments: {e}")))
}

fn out<T: Serialize>(value: T) -> Result<Value> {
    Ok(serde_json::to_value(value)?)
}

impl Core {
    /// Runs one contract operation. Both transports go through here.
    pub fn dispatch(&self, name: &str, args: Value) -> Result<Value> {
        match name {
            "projectOpen" => {
                let a: Root = parse(args)?;
                out(self.project_open(&a.root)?)
            }
            "projectCreate" => {
                let a: Create = parse(args)?;
                out(self.project_create(&a.parent, &a.name, &a.template)?)
            }
            "projectImportZip" => {
                let a: Import = parse(args)?;
                out(self.project_import_zip(&a.zip_path, &a.parent, &a.name)?)
            }
            "projectExportZip" => {
                let a: Dest = parse(args)?;
                Ok(json!({ "fileCount": self.project_export_zip(&a.project_id, &a.dest)? }))
            }
            "projectClose" => {
                let a: Id = parse(args)?;
                self.project_close(&a.project_id);
                Ok(Value::Null)
            }
            "projectRecent" => out(self.project_recent()),
            "projectSetConfig" => {
                let a: SetConfig = parse(args)?;
                out(self.project_set_config(&a.project_id, a.config)?)
            }
            "projectSetTrust" => {
                let a: Trust = parse(args)?;
                out(self.project_set_trust(&a.project_id, a.trusted)?)
            }
            "fsTree" => {
                let a: Id = parse(args)?;
                out(self.fs_tree(&a.project_id)?)
            }
            "fsReadText" => {
                let a: AtPath = parse(args)?;
                out(self.fs_read_text(&a.project_id, &a.path)?)
            }
            "fsReadBinary" => {
                let a: AtPath = parse(args)?;
                out(self.fs_read_binary(&a.project_id, &a.path)?)
            }
            "fsWriteText" => {
                let a: WriteText = parse(args)?;
                let rev = self.fs_write_text(
                    &a.project_id,
                    &a.path,
                    &a.text,
                    a.base_rev.as_deref(),
                    a.encoding,
                )?;
                Ok(json!({ "rev": rev }))
            }
            "fsWriteBinary" => {
                let a: WriteBinary = parse(args)?;
                let rev = self.fs_write_binary(&a.project_id, &a.path, &a.base64, a.overwrite)?;
                Ok(json!({ "rev": rev }))
            }
            "fsExtractZip" => {
                let a: Extract = parse(args)?;
                out(self.fs_extract_zip(&a.project_id, &a.path, &a.dir)?)
            }
            "fsCreateDir" => {
                let a: AtPath = parse(args)?;
                out(self.fs_create_dir(&a.project_id, &a.path)?)
            }
            "fsDelete" => {
                let a: AtPath = parse(args)?;
                out(self.fs_delete(&a.project_id, &a.path)?)
            }
            "fsDuplicate" => {
                let a: AtPath = parse(args)?;
                Ok(json!({ "path": self.fs_duplicate(&a.project_id, &a.path)? }))
            }
            "fsRename" => {
                let a: Rename = parse(args)?;
                out(self.fs_rename(&a.project_id, &a.from, &a.to)?)
            }
            "searchProject" => {
                let a: Search = parse(args)?;
                out(self.search_project(
                    &a.project_id,
                    &a.query,
                    a.regex,
                    a.case_sensitive,
                    a.whole_word,
                )?)
            }
            "snapshotCreate" => {
                let a: Label = parse(args)?;
                out(self.snapshot_create(&a.project_id, a.label)?)
            }
            "snapshotList" => {
                let a: Id = parse(args)?;
                out(self.snapshot_list(&a.project_id)?)
            }
            "snapshotReadFile" => {
                let a: SnapFile = parse(args)?;
                Ok(json!({ "text": self.snapshot_read_file(&a.project_id, &a.id, &a.path)? }))
            }
            "snapshotFiles" => {
                let a: Snap = parse(args)?;
                out(self.snapshot_files(&a.project_id, &a.id)?)
            }
            "snapshotRestore" => {
                let a: Snap = parse(args)?;
                out(self.snapshot_restore(&a.project_id, &a.id)?)
            }
            "recoverySave" => {
                let a: Recovery = parse(args)?;
                out(self.recovery_save(&a.project_id, &a.path, a.text, a.base_rev)?)
            }
            "recoveryList" => {
                let a: Id = parse(args)?;
                out(self.recovery_list(&a.project_id)?)
            }
            "recoveryDiscard" => {
                let a: AtPath = parse(args)?;
                out(self.recovery_discard(&a.project_id, &a.path)?)
            }
            "toolchainDetect" => out(toolchain::detect()),
            "toolchainChoose" => {
                let a: TexDir = parse(args)?;
                out(self.toolchain_choose(a.dir.as_deref())?)
            }
            "reportSave" => {
                let a: Report = parse(args)?;
                out(self.report_save(&a.dest, &a.text)?)
            }
            "buildRun" => {
                let a: Run = parse(args)?;
                out(self.build_run(&a.project_id, a.root_document.as_deref())?)
            }
            "buildStandalone" => {
                let a: Alone = parse(args)?;
                out(self.build_standalone(&a.project_id, &a.source, &a.name)?)
            }
            "renderSnippet" => {
                let a: Snippet = parse(args)?;
                out(self.render_snippet(
                    &a.project_id,
                    &a.snippet,
                    a.document.as_deref(),
                    &a.slot,
                )?)
            }
            "buildCancel" => {
                let a: Id = parse(args)?;
                out(self.build_cancel(&a.project_id)?)
            }
            "buildReadPdf" => {
                let a: Id = parse(args)?;
                out(self.build_read_pdf(&a.project_id)?)
            }
            "buildReadAux" => {
                let a: Id = parse(args)?;
                out(self.build_read_aux(&a.project_id)?)
            }
            "buildExportPdf" => {
                let a: Dest = parse(args)?;
                out(self.build_export_pdf(&a.project_id, &a.dest)?)
            }
            "buildClean" => {
                let a: Id = parse(args)?;
                out(self.build_clean(&a.project_id)?)
            }
            "layoutMap" => {
                let a: Id = parse(args)?;
                out(self.layout_map(&a.project_id)?)
            }
            "layoutLines" => {
                let a: Spans = parse(args)?;
                out(self.layout_lines(&a.project_id, &a.path, &a.spans)?)
            }
            "synctexForward" => {
                let a: Forward = parse(args)?;
                out(self.synctex_forward(&a.project_id, &a.path, a.line)?)
            }
            "synctexInverse" => {
                let a: Inverse = parse(args)?;
                out(self.synctex_inverse(&a.project_id, a.page, a.x, a.y)?)
            }
            _ => Err(CoreError::not_found(format!("unknown operation {name:?}"))),
        }
    }
}
