use serde::{Deserialize, Serialize};

pub type Rev = String;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Pdflatex,
    Xelatex,
    Lualatex,
    Tectonic,
}

impl Engine {
    pub fn name(self) -> &'static str {
        match self {
            Engine::Pdflatex => "pdflatex",
            Engine::Xelatex => "xelatex",
            Engine::Lualatex => "lualatex",
            Engine::Tectonic => "tectonic",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s.to_ascii_lowercase().as_str() {
            "pdflatex" => Some(Engine::Pdflatex),
            "xelatex" => Some(Engine::Xelatex),
            "lualatex" => Some(Engine::Lualatex),
            "tectonic" => Some(Engine::Tectonic),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub path: String,
    pub name: String,
    pub kind: &'static str,
    pub size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<FileNode>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildConfig {
    pub root_document: Option<String>,
    pub engine: Engine,
    pub use_latexmk: bool,
    pub extra_args: Vec<String>,
    pub build_dir: String,
    pub timeout_secs: u64,
    pub auto_compile: bool,
    pub shell_escape: bool,
}

impl Default for BuildConfig {
    fn default() -> Self {
        Self {
            root_document: None,
            engine: Engine::Pdflatex,
            use_latexmk: true,
            extra_args: Vec::new(),
            build_dir: crate::config::DEFAULT_BUILD_DIR.to_string(),
            timeout_secs: 120,
            auto_compile: false,
            shell_escape: false,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub id: String,
    pub root: String,
    pub name: String,
    pub trusted: bool,
    pub config: BuildConfig,
    pub root_candidates: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Encoding {
    #[serde(rename = "utf-8")]
    Utf8,
    #[serde(rename = "utf-8-bom")]
    Utf8Bom,
    #[serde(rename = "latin1")]
    Latin1,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    pub path: String,
    pub text: String,
    pub rev: Rev,
    pub encoding: Encoding,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
    Info,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Latex,
    Bibtex,
    Biber,
    Engine,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub severity: Severity,
    pub message: String,
    pub file: Option<String>,
    pub line: Option<u32>,
    pub source: Source,
    pub hint: Option<String>,
    pub context: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum BuildStatus {
    Success,
    Failed,
    Cancelled,
    Timeout,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildResult {
    pub build_id: String,
    pub status: BuildStatus,
    pub duration_ms: u64,
    pub pdf_available: bool,
    pub pdf_rev: Option<Rev>,
    pub diagnostics: Vec<Diagnostic>,
    pub log: String,
    pub command: String,
    /// The PDF a successful compile wrote, as an absolute path.
    pub pdf_path: Option<String>,
    /// What the kept PDF was built from, if that was not the main document.
    pub document: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct AuxText {
    pub text: String,
}

#[derive(Debug, Serialize)]
pub struct KeptPdf {
    #[serde(flatten)]
    pub pdf: crate::Binary,
    /// As in `BuildResult`.
    pub document: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Tool {
    pub name: String,
    pub path: Option<String>,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Toolchain {
    pub tools: Vec<Tool>,
    pub distribution: Option<String>,
    /// The TeX folder chosen by hand.
    pub chosen: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SnapshotReason {
    Manual,
    Auto,
    BeforeRestore,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: String,
    pub created_at: String,
    pub label: Option<String>,
    pub reason: SnapshotReason,
    pub file_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryEntry {
    pub path: String,
    pub text: String,
    pub base_rev: Option<Rev>,
    pub saved_at: String,
    pub disk_rev: Option<Rev>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchHit {
    pub path: String,
    pub line: u32,
    pub column: u32,
    pub length: u32,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchResult {
    pub hits: Vec<SearchHit>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentProject {
    pub root: String,
    pub name: String,
    pub opened_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PdfRect {
    pub page: u32,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SourcePos {
    pub path: String,
    pub line: u32,
    pub column: u32,
}
