//! Reference implementation of the Litcius Workspace Protocol 1.0
//! (`WORKSPACE_PROTOCOL.md`, `ARTIFACT_SPECIFICATION.md`).
//!
//! The file system is the source of truth. [`Workspace::open`] never writes.
mod claims;
mod error;
mod fsio;
mod graph;
mod json;
mod model;
mod paths;
mod publish;
mod status;
mod validate;
mod values;
mod workspace;

pub use claims::{Anchor, AuditEvent, Change, Claim, Evidence, Seen, Snapshot};
pub use error::{Code, Error, Result};
pub use fsio::hash_bytes;
pub use graph::{Cycle, Graph};
pub use json::{canonical, migrate, SCHEMA_VERSION};
pub use model::*;
pub use paths::{check_name, check_relative, fold, latex_path};
pub use publish::{Publication, Recovery};
pub use status::{ArtifactStatus, Report, State};
pub use validate::check_id;
pub use values::{
    check_macro_name, collisions, escape_latex, escape_unit, latex_number, NumericValue, ValueSet,
    RESERVED_MACROS,
};
pub use workspace::{Catalog, Problem, Revision, Versioned, Workspace};
