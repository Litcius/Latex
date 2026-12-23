//! Structural rules, the same as `protocol/schemas/v1`, plus the few rules a
//! schema cannot express.
use crate::error::{Error, Result};
use crate::paths;
use crate::values;
use serde_json::{Map, Value};

#[doc(hidden)]
#[derive(Debug, Clone, Copy)]
pub enum Kind {
    Workspace,
    Manifest,
    Dependencies,
    Settings,
    Values,
    Metadata,
    Claim,
    AuditEvent,
}

type Object = Map<String, Value>;

fn fail<T>(m: impl std::fmt::Display) -> Result<T> {
    Err(Error::input(m.to_string()))
}

fn object<'a>(v: &'a Value, what: &str) -> Result<&'a Object> {
    v.as_object()
        .map_or_else(|| fail(format!("{what} must be an object")), Ok)
}

fn array<'a>(v: &'a Value, what: &str) -> Result<&'a Vec<Value>> {
    v.as_array()
        .map_or_else(|| fail(format!("{what} must be an array")), Ok)
}

fn string<'a>(v: &'a Value, what: &str) -> Result<&'a str> {
    v.as_str()
        .map_or_else(|| fail(format!("{what} must be a string")), Ok)
}

fn optional(o: &Object, key: &str, check: impl Fn(&Value) -> Result<()>) -> Result<()> {
    o.get(key).map_or(Ok(()), check)
}

fn required<'a>(o: &'a Object, key: &str) -> Result<&'a Value> {
    o.get(key)
        .map_or_else(|| fail(format!("{key} is required")), Ok)
}

fn text(o: &Object, key: &str) -> Result<()> {
    optional(o, key, |v| string(v, key).map(drop))
}

fn non_empty(v: &Value, what: &str) -> Result<()> {
    if string(v, what)?.is_empty() {
        return fail(format!("{what} must not be empty"));
    }
    Ok(())
}

/// `^[a-z0-9]([a-z0-9._-]{0,126}[a-z0-9_-])?$`, not a Windows device name.
pub fn check_id(id: &str) -> Result<()> {
    let ok = !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
        && !id.starts_with(['.', '_', '-'])
        && paths::check_name(id).is_ok();
    if ok {
        Ok(())
    } else {
        fail(format!("invalid artifact id {id:?}"))
    }
}

fn id(v: &Value) -> Result<()> {
    check_id(string(v, "artifact id")?)
}

fn hash(v: &Value) -> Result<()> {
    let ok = string(v, "hash")?.strip_prefix("sha256:").is_some_and(|h| {
        h.len() == 64 && h.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    });
    if ok {
        Ok(())
    } else {
        fail("hash must be \"sha256:\" and 64 lowercase hex digits")
    }
}

/// RFC 3339 shape, e.g. `2026-01-02T03:04:05Z`.
fn timestamp(v: &Value) -> Result<()> {
    let s = string(v, "timestamp")?.as_bytes();
    let shape = |s: &[u8], pattern: &str| {
        s.len() == pattern.len()
            && s.iter().zip(pattern.bytes()).all(|(&c, p)| match p {
                b'0' => c.is_ascii_digit(),
                b'+' => c == b'+' || c == b'-',
                p => c == p,
            })
    };
    let ok = s.len() >= 20 && shape(&s[..19], "0000-00-00T00:00:00") && {
        let mut rest = &s[19..];
        if let Some(fraction) = rest.strip_prefix(b".") {
            let digits = fraction.iter().take_while(|b| b.is_ascii_digit()).count();
            if digits == 0 {
                return fail("bad timestamp");
            }
            rest = &fraction[digits..];
        }
        rest == b"Z" || shape(rest, "+00:00")
    };
    if ok {
        Ok(())
    } else {
        fail("timestamp must be RFC 3339")
    }
}

const SECRET_KEYS: [&str; 10] = [
    "password",
    "passwd",
    "secret",
    "clientsecret",
    "token",
    "accesstoken",
    "refreshtoken",
    "apikey",
    "privatekey",
    "credentials",
];

fn secret_key(k: &str) -> Result<()> {
    let plain: String = k
        .chars()
        .filter(|c| !matches!(c, '_' | '-'))
        .collect::<String>()
        .to_ascii_lowercase();
    if SECRET_KEYS.contains(&plain.as_str()) {
        return fail(format!(
            "{k:?}: credentials must not be stored in a workspace"
        ));
    }
    Ok(())
}

fn evidence_refs(v: &Value) -> Result<()> {
    let list = array(v, "evidence")?;
    if list.is_empty() || list.len() > 50 {
        return fail("evidence has 1 to 50 entries");
    }
    for item in list {
        let item = object(item, "evidence")?;
        id(required(item, "artifactId")?)?;
        optional(item, "valueName", |v| non_empty(v, "valueName"))?;
    }
    Ok(())
}

fn snapshot(v: &Value) -> Result<()> {
    let o = object(v, "snapshot")?;
    optional(o, "text", hash)?;
    for seen in array(required(o, "evidence")?, "evidence")? {
        let seen = object(seen, "evidence")?;
        id(required(seen, "artifactId")?)?;
        optional(seen, "contentHash", hash)?;
        for key in ["valueName", "value", "uncertainty", "unit"] {
            text(seen, key)?;
        }
    }
    Ok(())
}

fn claim(o: &Object) -> Result<()> {
    id(required(o, "claimId")?)?;
    timestamp(required(o, "createdAt")?)?;
    evidence_refs(required(o, "evidence")?)?;
    let anchor = object(required(o, "anchor")?, "anchor")?;
    non_empty(required(anchor, "path")?, "anchor.path")?;
    paths::check_relative(string(required(anchor, "path")?, "anchor.path")?)?;
    short(required(anchor, "quote")?, "anchor.quote", 4000)?;
    snapshot(required(o, "baseline")?)?;
    optional(o, "note", |v| short(v, "note", 4000).map(drop))
}

/// Refuses keys that look like credentials, anywhere below `v`.
fn no_credentials(v: &Value) -> Result<()> {
    match v {
        Value::Object(o) => o.iter().try_for_each(|(k, v)| {
            secret_key(k)?;
            no_credentials(v)
        }),
        Value::Array(a) => a.iter().try_for_each(no_credentials),
        _ => Ok(()),
    }
}

/// The keys of `columns` are the user's column names, so only what is stored
/// under each of them is checked.
fn metadata(o: &Object) -> Result<()> {
    for (key, value) in o {
        secret_key(key)?;
        match key.as_str() {
            "columns" => {}
            "description" => {
                short(value, "description", 4000)?;
            }
            _ => no_credentials(value)?,
        }
    }
    let Some(columns) = o.get("columns") else {
        return Ok(());
    };
    for (name, column) in object(columns, "columns")? {
        let column = object(column, name)?;
        column.iter().try_for_each(|(k, v)| {
            secret_key(k)?;
            no_credentials(v)
        })?;
        optional(column, "unit", |v| short(v, "unit", 200))?;
        optional(column, "description", |v| short(v, "description", 4000))?;
        optional(column, "uncertainty", |v| {
            let u = object(v, "uncertainty")?;
            match (u.len(), u.get("constant"), u.get("column")) {
                (1, Some(c), _) => {
                    let c = string(c, "uncertainty.constant")?;
                    if c.starts_with('-') || values::decimal(c).is_none() {
                        return fail("uncertainty.constant must be a non-negative decimal string");
                    }
                    Ok(())
                }
                (1, _, Some(c)) => non_empty(c, "uncertainty.column"),
                _ => fail("uncertainty is {\"constant\": \"0.1\"} or {\"column\": name}"),
            }
        })?;
    }
    Ok(())
}

fn short(v: &Value, what: &str, max: usize) -> Result<()> {
    if string(v, what)?.chars().count() > max {
        return fail(format!("{what} is too long"));
    }
    Ok(())
}

fn manifest(o: &Object) -> Result<()> {
    id(required(o, "artifactId")?)?;
    non_empty(required(o, "type")?, "type")?;
    let path = string(required(o, "path")?, "path")?;
    paths::check_relative(path)?;
    if paths::is_private(path) {
        return fail("artifacts may not live in .git or .litcius");
    }
    if let Some(deps) = o.get("dependencies") {
        let deps = array(deps, "dependencies")?;
        deps.iter().try_for_each(id)?;
        unique(deps.iter().filter_map(Value::as_str), "dependency")?;
    }
    for key in ["name", "format", "unit"] {
        text(o, key)?;
    }
    optional(o, "contentHash", hash)?;
    optional(o, "createdAt", timestamp)?;
    optional(o, "modifiedAt", timestamp)?;
    optional(o, "frozen", |v| match v {
        Value::Bool(_) => Ok(()),
        _ => fail("frozen must be a boolean"),
    })?;
    optional(o, "provenance", |v| {
        array(v, "provenance")?
            .iter()
            .try_for_each(|p| string(p, "provenance").map(drop))
    })?;
    optional(o, "validation", |v| {
        let v = object(v, "validation")?;
        let status = string(required(v, "status")?, "status")?;
        if !["passed", "warning", "failed"].contains(&status) {
            return fail("validation.status must be passed, warning or failed");
        }
        optional(v, "messages", |m| {
            array(m, "messages")?
                .iter()
                .try_for_each(|m| string(m, "message").map(drop))
        })
    })?;
    optional(o, "generation", |v| {
        let g = object(v, "generation")?;
        optional(g, "generationId", |v| non_empty(v, "generationId"))?;
        optional(g, "generator", |v| {
            let v = object(v, "generator")?;
            non_empty(required(v, "name")?, "generator.name")?;
            text(v, "version")
        })?;
        optional(g, "generatedAt", timestamp)?;
        optional(g, "inputs", |v| {
            object(v, "inputs")?.iter().try_for_each(|(k, v)| {
                check_id(k)?;
                hash(v)
            })
        })?;
        optional(g, "configuration", |v| object(v, "configuration").map(drop))?;
        optional(g, "members", |v| {
            array(v, "members")?.iter().try_for_each(id)
        })
    })
}

fn unique<'a>(items: impl Iterator<Item = &'a str>, what: &str) -> Result<()> {
    let mut seen = std::collections::BTreeSet::new();
    for item in items {
        if !seen.insert(item) {
            return fail(format!("duplicate {what} {item:?}"));
        }
    }
    Ok(())
}

pub(crate) fn check(kind: Kind, doc: &Value) -> Result<()> {
    let o = object(doc, "document")?;
    crate::json::version_of(doc)?;
    if !matches!(kind, Kind::Metadata) {
        no_credentials(doc)?;
    }
    match kind {
        Kind::Metadata => metadata(o),
        Kind::Manifest => manifest(o),
        Kind::Workspace => {
            text(o, "name")?;
            optional(o, "directories", |v| {
                let dirs = object(v, "directories")?;
                let known = crate::model::Directories::default();
                let known = serde_json::to_value(known).unwrap_or_default();
                dirs.iter()
                    .filter(|(k, _)| known.get(k.as_str()).is_some())
                    .try_for_each(|(k, v)| match string(v, k)? {
                        "." => Ok(()),
                        dir if paths::is_private(dir) => fail(format!("{k}: reserved folder")),
                        dir => paths::check_relative(dir),
                    })
            })
        }
        Kind::Dependencies => {
            for edge in array(required(o, "edges")?, "edges")? {
                let edge = object(edge, "edge")?;
                id(required(edge, "dependency")?)?;
                id(required(edge, "dependent")?)?;
            }
            Ok(())
        }
        Kind::Settings => {
            optional(o, "regeneration", |v| match string(v, "regeneration")? {
                "manual" | "onSave" | "automatic" => Ok(()),
                _ => fail("regeneration must be manual, onSave or automatic"),
            })?;
            optional(o, "historyLimit", |v| match v.as_u64() {
                Some(1..=1000) => Ok(()),
                _ => fail("historyLimit must be between 1 and 1000"),
            })
        }
        Kind::Values => values::check(o),
        Kind::Claim => claim(o),
        Kind::AuditEvent => {
            id(required(o, "eventId")?)?;
            timestamp(required(o, "at")?)?;
            non_empty(required(o, "kind")?, "kind")?;
            optional(o, "claimId", id)?;
            optional(o, "reviewed", snapshot)?;
            optional(o, "artifacts", |v| {
                for change in array(v, "artifacts")? {
                    let change = object(change, "artifact")?;
                    id(required(change, "artifactId")?)?;
                    optional(change, "before", hash)?;
                    optional(change, "after", hash)?;
                }
                Ok(())
            })
        }
    }
}
