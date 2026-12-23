//! Claim-to-evidence links (`.litcius/claims`) and the audit record
//! (`.litcius/audit`). One file per claim and one per event, so that work added
//! on two branches merges without conflict.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::fsio;
use crate::model::{Document, Extra};
use crate::validate::{self, check_id};
use crate::workspace::{Problem, Revision, Versioned, Workspace};
use crate::SCHEMA_VERSION;

const MAX_CLAIMS: usize = 5_000;
const MAX_EVENTS: usize = 50_000;
const MAX_FILE: u64 = 1 << 20;

/// What a claim rests on: an artifact, or one value of a value set.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    pub artifact_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_name: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// A piece of evidence as it was at some moment.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Seen {
    pub artifact_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uncertainty: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// The evidence and the hash of the claim's text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Snapshot {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    pub evidence: Vec<Seen>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// Where the claim was written. The place itself is found by its markers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Anchor {
    pub path: String,
    /// The claim's text with white space collapsed, to help recover a lost link.
    pub quote: String,
    #[serde(flatten)]
    pub extra: Extra,
}

/// `.litcius/claims/<claimId>.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Claim {
    pub schema_version: String,
    pub claim_id: String,
    pub created_at: String,
    pub evidence: Vec<Evidence>,
    pub anchor: Anchor,
    /// The state when the link was made.
    pub baseline: Snapshot,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Change {
    #[serde(rename = "artifactId")]
    pub artifact_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// `.litcius/audit/<eventId>.json`. Appended, not protected against editing.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEvent {
    pub schema_version: String,
    pub event_id: String,
    pub at: String,
    /// `review`, `publication`, `regeneration`, `claimCreated`,
    /// `claimReanchored` or `claimRemoved`; others are preserved.
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub claim_id: Option<String>,
    /// What the user saw when reviewing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reviewed: Option<Snapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artifacts: Option<Vec<Change>>,
    #[serde(flatten)]
    pub extra: Extra,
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
document!(Claim, Claim);
document!(AuditEvent, AuditEvent);

impl AuditEvent {
    /// A new event, stamped with the time and a unique id.
    pub fn new(kind: &str) -> Self {
        let at = fsio::now();
        Self {
            schema_version: SCHEMA_VERSION.into(),
            event_id: fsio::unique_id(),
            at,
            kind: kind.into(),
            claim_id: None,
            reviewed: None,
            artifacts: None,
            extra: Extra::new(),
        }
    }
}

impl Claim {
    pub fn new(evidence: Vec<Evidence>, anchor: Anchor, baseline: Snapshot) -> Self {
        let id = fsio::unique_id();
        let hash = fsio::hash_bytes(id.as_bytes());
        Self {
            schema_version: SCHEMA_VERSION.into(),
            claim_id: format!("claim-{}", &hash[7..19]),
            created_at: fsio::now(),
            evidence,
            anchor,
            baseline,
            note: None,
            extra: Extra::new(),
        }
    }
}

impl Workspace {
    fn record(&self, folder: &str, id: &str) -> Result<PathBuf> {
        check_id(id)?;
        self.internal(&format!("{folder}/{id}.json"))
    }

    /// The documents of a record folder, by file name, and what was unreadable.
    fn records<T: Document>(
        &self,
        folder: &str,
        limit: usize,
        id: impl Fn(&T) -> &str,
    ) -> Result<(Vec<Versioned<T>>, Vec<Problem>)> {
        let dir = self.internal(folder)?;
        let entries = match std::fs::read_dir(&dir) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Default::default()),
            Err(e) => return Err(e.into()),
        };
        let mut names: Vec<String> = entries
            .filter_map(|e| e.ok()?.file_name().into_string().ok())
            .filter(|n| n.ends_with(".json") && !n.starts_with(fsio::TEMP_PREFIX))
            .collect();
        names.sort();
        if names.len() > limit {
            return Err(Error::input(format!("too many files in {folder}")));
        }
        let (mut found, mut problems) = (Vec::new(), Vec::new());
        for name in names {
            let read = self
                .internal(&format!("{folder}/{name}"))
                .and_then(|p| self.read_document::<T>(&p, MAX_FILE));
            let message = match read {
                Ok(Some(d)) if format!("{}.json", id(&d.value)) == name => {
                    found.push(d);
                    continue;
                }
                Ok(Some(_)) => "file name does not match its id (sync conflict copy?)".into(),
                Ok(None) => continue,
                Err(e) => e.message,
            };
            problems.push(Problem {
                path: format!(".litcius/{folder}/{name}"),
                artifact: None,
                message,
            });
        }
        Ok((found, problems))
    }

    pub fn claims(&self) -> Result<(Vec<Versioned<Claim>>, Vec<Problem>)> {
        self.records("claims", MAX_CLAIMS, |c: &Claim| &c.claim_id)
    }

    pub fn claim(&self, id: &str) -> Result<Option<Versioned<Claim>>> {
        self.read_document(&self.record("claims", id)?, MAX_FILE)
    }

    /// Writes one claim; see [`Versioned`] for `expected`.
    pub fn save_claim(&self, claim: &Claim, expected: Option<&Revision>) -> Result<Revision> {
        self.write_document(&self.record("claims", &claim.claim_id)?, claim, expected)
    }

    pub fn remove_claim(&self, id: &str, expected: &Revision) -> Result<()> {
        self.writable()?;
        let path = self.record("claims", id)?;
        let _lock = self.lock()?;
        self.check_revision(&path, Some(expected))?;
        Ok(std::fs::remove_file(path)?)
    }

    /// Events, oldest first.
    pub fn events(&self) -> Result<(Vec<AuditEvent>, Vec<Problem>)> {
        let (found, problems) = self.records("audit", MAX_EVENTS, |e: &AuditEvent| &e.event_id)?;
        let mut events: Vec<AuditEvent> = found.into_iter().map(|e| e.value).collect();
        events.sort_by_cached_key(|e| (fsio::instant(&e.at), e.event_id.clone()));
        Ok((events, problems))
    }

    /// Adds an event. An existing one is never rewritten.
    pub fn append_event(&self, event: &AuditEvent) -> Result<()> {
        self.write_document(&self.record("audit", &event.event_id)?, event, None)?;
        Ok(())
    }
}
