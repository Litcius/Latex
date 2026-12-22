//! Canonical JSON, limits, versions and migration.
use crate::error::{Code, Error, Result};
use serde_json::{Map, Value};

pub(crate) const MAX_MANIFEST: u64 = 1 << 20;
pub(crate) const MAX_METADATA: u64 = 4 << 20;
const MAX_DEPTH: usize = 64;

/// The major schema version this library writes.
pub const MAJOR: u64 = 1;
/// The schema version written to new files.
pub const SCHEMA_VERSION: &str = "1.0";

fn sorted(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let mut out = Map::new();
            for k in keys {
                out.insert(k.clone(), sorted(&map[k]));
            }
            Value::Object(out)
        }
        Value::Array(items) => Value::Array(items.iter().map(sorted).collect()),
        other => other.clone(),
    }
}

/// Canonical form: keys sorted by code point, two-space indentation, LF, one
/// final newline.
pub fn canonical(value: &Value) -> Vec<u8> {
    let mut out = serde_json::to_vec_pretty(&sorted(value)).expect("JSON values serialize");
    out.push(b'\n');
    out
}

fn too_deep(bytes: &[u8]) -> bool {
    let (mut depth, mut string, mut escape) = (0usize, false, false);
    for &b in bytes {
        if string {
            match b {
                _ if escape => escape = false,
                b'\\' => escape = true,
                b'"' => string = false,
                _ => {}
            }
        } else {
            match b {
                b'"' => string = true,
                b'{' | b'[' => depth += 1,
                b'}' | b']' => depth = depth.saturating_sub(1),
                _ => {}
            }
        }
        if depth > MAX_DEPTH {
            return true;
        }
    }
    false
}

/// Parses untrusted JSON with a nesting limit. A UTF-8 BOM is tolerated.
pub fn parse(bytes: &[u8]) -> Result<Value> {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    if too_deep(bytes) {
        return Err(Error::input("JSON is nested too deeply"));
    }
    serde_json::from_slice(bytes).map_err(|e| Error::input(format!("invalid JSON: {e}")))
}

/// `(major, minor)` of a document's `schemaVersion`.
pub fn version_of(doc: &Value) -> Result<(u64, u64)> {
    let text = doc.get("schemaVersion").and_then(Value::as_str);
    text.and_then(|t| {
        let (major, minor) = t.split_once('.')?;
        let number = |s: &str| {
            (!s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
                .then(|| s.parse::<u64>().ok())
                .flatten()
        };
        Some((number(major)?, number(minor)?))
    })
    .ok_or_else(|| Error::input("schemaVersion must be a \"major.minor\" string"))
}

type Step = fn(Value) -> Result<Value>;

/// Upgrades for older major versions: `(from_major, step)`. Empty in 1.x.
const STEPS: &[(u64, Step)] = &[];

fn migrate_with(mut doc: Value, steps: &[(u64, Step)]) -> Result<(Value, bool)> {
    let mut changed = false;
    loop {
        let (major, _) = version_of(&doc)?;
        if major >= MAJOR {
            return Ok((doc, changed));
        }
        let Some((_, step)) = steps.iter().find(|(from, _)| *from == major) else {
            return Err(Error::new(
                Code::Unsupported,
                format!("no migration from schema version {major}.x"),
            ));
        };
        doc = step(doc)?;
        if version_of(&doc)?.0 <= major {
            return Err(Error::input("migration step did not raise the version"));
        }
        changed = true;
    }
}

/// Brings a document up to the current major version. Returns whether it
/// changed. Newer documents are returned untouched (and are read-only).
pub fn migrate(doc: Value) -> Result<(Value, bool)> {
    migrate_with(doc, STEPS)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn migration_applies_steps_in_order() {
        let step: Step = |mut doc| {
            let id = doc.as_object_mut().unwrap().remove("id").unwrap();
            doc["artifactId"] = id;
            doc["schemaVersion"] = json!("1.0");
            Ok(doc)
        };
        let old = json!({"schemaVersion": "0.9", "id": "a", "kept": true});
        let (new, changed) = migrate_with(old.clone(), &[(0, step)]).unwrap();
        assert!(changed);
        assert_eq!(
            new,
            json!({"schemaVersion": "1.0", "artifactId": "a", "kept": true})
        );
        assert_eq!(migrate(old).unwrap_err().code, Code::Unsupported);
        for current in ["1.0", "1.7", "2.0"] {
            let doc = json!({ "schemaVersion": current });
            assert_eq!(migrate(doc.clone()).unwrap(), (doc, false));
        }
        assert!(migrate(json!({"schemaVersion": "1"})).is_err());
    }

    #[test]
    fn canonical_sorts_and_depth_is_bounded() {
        assert_eq!(
            canonical(&json!({"b": 1, "a": {"d": 2, "c": "x"}})),
            b"{\n  \"a\": {\n    \"c\": \"x\",\n    \"d\": 2\n  },\n  \"b\": 1\n}\n"
        );
        let deep = "[".repeat(100_000);
        assert!(parse(deep.as_bytes()).is_err());
        assert!(parse(format!("{{\"a\":\"{deep}\"}}").as_bytes()).is_ok());
    }
}
