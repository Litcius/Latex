//! The documents of the protocol. Unknown fields are kept in `extra`.
use crate::error::{Error, Result};
use crate::json::{self, SCHEMA_VERSION};
use crate::{paths, validate};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

pub type Extra = Map<String, Value>;

/// A protocol document with its own schema.
pub trait Document: Serialize + DeserializeOwned {
    #[doc(hidden)]
    const KIND: validate::Kind;
    fn schema_version(&self) -> &str;

    /// Parses, migrates and validates untrusted bytes. A document of a newer
    /// major version is accepted if it can still be understood.
    fn from_json(bytes: &[u8]) -> Result<Self> {
        let (value, _) = json::migrate(json::parse(bytes)?)?;
        if json::version_of(&value)?.0 == json::MAJOR {
            validate::check(Self::KIND, &value)?;
        }
        serde_json::from_value(value).map_err(|e| Error::input(e.to_string()))
    }

    /// Validates and serializes to canonical JSON. Refuses newer major versions.
    fn to_json(&self) -> Result<Vec<u8>> {
        let value = serde_json::to_value(self).map_err(|e| Error::input(e.to_string()))?;
        if json::version_of(&value)?.0 != json::MAJOR {
            return Err(Error::new(
                crate::Code::Unsupported,
                format!("schema version {} is read-only here", self.schema_version()),
            ));
        }
        validate::check(Self::KIND, &value)?;
        Ok(json::canonical(&value))
    }
}

macro_rules! document {
    ($type:ty, $kind:ident) => {
        impl Document for $type {
            const KIND: validate::Kind = validate::Kind::$kind;
            fn schema_version(&self) -> &str {
                &self.schema_version
            }
        }
    };
}

fn is_default(directories: &Directories) -> bool {
    *directories == Directories::default()
}

fn version() -> String {
    SCHEMA_VERSION.into()
}

/// Folder layout, relative to the workspace root. `"."` is the root itself.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Directories {
    pub raw_data: String,
    pub processed_data: String,
    pub metadata: String,
    pub pipelines: String,
    pub models: String,
    pub scripts: String,
    pub notebooks: String,
    pub figures: String,
    pub tables: String,
    pub values: String,
    pub manifests: String,
    pub manuscript: String,
    pub supplementary: String,
    pub snapshots: String,
    pub documentation: String,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Default for Directories {
    fn default() -> Self {
        Self {
            raw_data: "data/raw".into(),
            processed_data: "data/processed".into(),
            metadata: "data/metadata".into(),
            pipelines: "analysis/pipelines".into(),
            models: "analysis/models".into(),
            scripts: "analysis/scripts".into(),
            notebooks: "analysis/notebooks".into(),
            figures: "results/figures".into(),
            tables: "results/tables".into(),
            values: "results/values".into(),
            manifests: "results/manifests".into(),
            manuscript: "manuscript".into(),
            supplementary: "supplementary".into(),
            snapshots: "snapshots".into(),
            documentation: "documentation".into(),
            extra: Extra::new(),
        }
    }
}

impl Directories {
    pub(crate) fn all(&self) -> [&str; 15] {
        [
            &self.raw_data,
            &self.processed_data,
            &self.metadata,
            &self.pipelines,
            &self.models,
            &self.scripts,
            &self.notebooks,
            &self.figures,
            &self.tables,
            &self.values,
            &self.manifests,
            &self.manuscript,
            &self.supplementary,
            &self.snapshots,
            &self.documentation,
        ]
    }
}

/// `.litcius/workspace.json`
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceConfig {
    pub schema_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "is_default")]
    pub directories: Directories,
    #[serde(flatten)]
    pub extra: Extra,
}
document!(WorkspaceConfig, Workspace);

impl Default for WorkspaceConfig {
    fn default() -> Self {
        Self {
            schema_version: version(),
            name: None,
            directories: Directories::default(),
            extra: Extra::new(),
        }
    }
}

/// `.litcius/settings.json`. Never holds credentials.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub schema_version: String,
    /// `manual` (assumed when absent), `onSave` or `automatic`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub regeneration: Option<String>,
    /// Previous generations kept per artifact; at least 1.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub history_limit: Option<u32>,
    #[serde(flatten)]
    pub extra: Extra,
}
document!(Settings, Settings);

impl Default for Settings {
    fn default() -> Self {
        Self {
            schema_version: version(),
            regeneration: None,
            history_limit: None,
            extra: Extra::new(),
        }
    }
}

/// A user-declared edge: `dependent` uses `dependency`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Edge {
    pub dependency: String,
    pub dependent: String,
    #[serde(flatten)]
    pub extra: Extra,
}

/// `.litcius/dependencies.json`
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeclaredDependencies {
    pub schema_version: String,
    pub edges: Vec<Edge>,
    #[serde(flatten)]
    pub extra: Extra,
}
document!(DeclaredDependencies, Dependencies);

impl Default for DeclaredDependencies {
    fn default() -> Self {
        Self {
            schema_version: version(),
            edges: Vec::new(),
            extra: Extra::new(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Generator {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// How an artifact's file was produced.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Generation {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generation_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generator: Option<Generator>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generated_at: Option<String>,
    /// Content hash of each dependency as it was used.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub inputs: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub configuration: Option<Extra>,
    /// Artifacts published together with this one, itself included.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub members: Vec<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Generation {
    /// Whether this records a generated file, as opposed to only the inputs a
    /// hand-written file was checked against.
    pub fn is_produced(&self) -> bool {
        self.generation_id.is_some() || self.generator.is_some()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Validation {
    /// `passed`, `warning` or `failed`.
    pub status: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub messages: Vec<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// What is known about one column of a dataset.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ColumnMetadata {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// `{"constant": "0.05"}` or `{"column": name}`: a standard uncertainty.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uncertainty: Option<Value>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// `data/metadata/*.json`, keyed by column name.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatasetMetadata {
    pub schema_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub columns: Option<BTreeMap<String, ColumnMetadata>>,
    #[serde(flatten)]
    pub extra: Extra,
}
document!(DatasetMetadata, Metadata);

/// `<manifests>/<artifactId>.json`. Absent optional fields mean "unknown".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub schema_version: String,
    pub artifact_id: String,
    #[serde(rename = "type")]
    pub artifact_type: String,
    /// The artifact's file, relative to the workspace root.
    pub path: String,
    #[serde(default)]
    pub dependencies: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub validation: Option<Validation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provenance: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frozen: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generation: Option<Generation>,
    #[serde(flatten)]
    pub extra: Extra,
}
document!(Manifest, Manifest);

/// The artifact types named by the specification. Other strings are preserved.
pub const ARTIFACT_TYPES: [&str; 12] = [
    "rawDataset",
    "processedDataset",
    "analysisConfiguration",
    "statisticalModel",
    "numericalResult",
    "equation",
    "figure",
    "table",
    "spectrum",
    "supplementaryMaterial",
    "manuscript",
    "publicationSnapshot",
];

impl Manifest {
    pub fn new(id: &str, artifact_type: &str, path: &str) -> Self {
        Self {
            schema_version: version(),
            artifact_id: id.into(),
            artifact_type: artifact_type.into(),
            path: paths::nfc(path),
            dependencies: Vec::new(),
            name: None,
            format: None,
            content_hash: None,
            created_at: None,
            modified_at: None,
            unit: None,
            validation: None,
            provenance: None,
            frozen: None,
            generation: None,
            extra: Extra::new(),
        }
    }
}
