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

/// Refuses keys that look like credentials, anywhere in the document.
fn no_credentials(v: &Value) -> Result<()> {
    match v {
        Value::Object(o) => o.iter().try_for_each(|(k, v)| {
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
            no_credentials(v)
        }),
        Value::Array(a) => a.iter().try_for_each(no_credentials),
        _ => Ok(()),
    }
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
    no_credentials(doc)?;
    match kind {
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
    }
}
