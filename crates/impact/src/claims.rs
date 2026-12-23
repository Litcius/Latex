//! Claims: LaTeX comment markers around text, linked to evidence.
//!
//! `%litcius:begin:<claimId>` ... `%litcius:end:<claimId>`. Comments rather
//! than a macro because they need nothing in the preamble, cannot stop a
//! compile without Litcius and are safe in moving arguments.

use std::collections::{BTreeMap, BTreeSet};

use litcius_workspace as ws;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::latex::{environments, float_body, line_of, normalized, uncommented, without_layout};
use crate::manuscript::{Manuscript, Source};
use crate::{evidence, Context};

const BEGIN: &str = "%litcius:begin:";
const END: &str = "%litcius:end:";
const VERBATIM: [&str; 4] = ["verbatim", "lstlisting", "minted", "filecontents"];

/// One marker comment: where it starts and where its line ends.
struct Marker {
    file: usize,
    begin: bool,
    at: usize,
    end: usize,
    id: String,
}

fn markers(manuscript: &Manuscript) -> Vec<Marker> {
    let mut out = Vec::new();
    for (file, source) in manuscript.files.iter().enumerate() {
        let verbatim = environments(&source.masked, &VERBATIM);
        let mut start = 0;
        for line in source.text.split_inclusive('\n') {
            // The first unescaped `%` of a line is where its comment starts.
            let masked = &source.masked[start..start + line.len()];
            let comment = line
                .bytes()
                .zip(masked.bytes())
                .position(|(t, m)| t == b'%' && m == b' ');
            if let Some(at) = comment {
                let text = line[at..].trim_end();
                for (prefix, begin) in [(BEGIN, true), (END, false)] {
                    let Some(id) = text.strip_prefix(prefix) else {
                        continue;
                    };
                    let at = start + at;
                    if !verbatim.iter().any(|(a, b)| (*a..*b).contains(&at))
                        && ws::check_id(id).is_ok()
                    {
                        out.push(Marker {
                            file,
                            begin,
                            at,
                            end: start + line.len(),
                            id: id.into(),
                        });
                    }
                }
            }
            start += line.len();
        }
    }
    out
}

struct Place<'a> {
    source: &'a Source,
    from: usize,
    to: usize,
}

/// The one pair of markers of a claim, or why there is none.
fn locate<'a>(
    manuscript: &'a Manuscript,
    all: &[Marker],
    id: &str,
) -> Result<Place<'a>, (&'static str, Vec<Value>)> {
    let mine: Vec<&Marker> = all.iter().filter(|m| m.id == id).collect();
    let listed = || {
        mine.iter()
            .map(|m| {
                let source = &manuscript.files[m.file];
                json!({ "file": source.path, "line": line_of(&source.text, m.at) })
            })
            .collect()
    };
    let begins: Vec<&&Marker> = mine.iter().filter(|m| m.begin).collect();
    let ends: Vec<&&Marker> = mine.iter().filter(|m| !m.begin).collect();
    match (begins.as_slice(), ends.as_slice()) {
        ([], []) => Err(("missing", Vec::new())),
        ([begin], [end]) if begin.file == end.file && begin.end <= end.at => Ok(Place {
            source: &manuscript.files[begin.file],
            from: begin.end,
            to: end.at,
        }),
        (b, e) if b.len() > 1 || e.len() > 1 => Err(("duplicated", listed())),
        _ => Err(("incomplete", listed())),
    }
}

/// Places where the quoted text stands now, to offer when a link is lost.
fn candidates(manuscript: &Manuscript, quote: &str) -> Vec<Value> {
    let words: Vec<&str> = quote.split(' ').collect();
    let mut out = Vec::new();
    if quote.len() < 20 {
        return out;
    }
    for source in &manuscript.files {
        // Offsets of the words, to report the line of a match.
        let mut found = Vec::new();
        let mut offset = 0;
        for word in source.masked.split_whitespace() {
            offset += source.masked[offset..].find(word).unwrap_or_default();
            found.push((offset, word));
            offset += word.len();
        }
        for window in found.windows(words.len()) {
            if window.iter().zip(&words).all(|(a, b)| a.1 == *b) {
                out.push(
                    json!({ "file": source.path, "line": line_of(&source.text, window[0].0) }),
                );
            }
        }
    }
    out.truncate(10);
    out
}

fn text_hash(normalized: &str) -> String {
    ws::hash_bytes(without_layout(normalized).as_bytes())
}

fn state_hash(snapshot: &ws::Snapshot) -> String {
    let value = serde_json::to_value(snapshot).unwrap_or_default();
    ws::hash_bytes(&ws::canonical(&value))
}

struct Assessed {
    state: &'static str,
    reasons: Vec<String>,
    anchor: Value,
    /// Present when the text and all evidence can be seen.
    now: Option<ws::Snapshot>,
    current: Vec<Option<ws::Seen>>,
}

fn assess(
    context: &Context<'_>,
    manuscript: &Manuscript,
    all: &[Marker],
    claim: &ws::Claim,
    reviewed: Option<&ws::Snapshot>,
) -> Assessed {
    let base = reviewed.unwrap_or(&claim.baseline);
    let current: Vec<Option<ws::Seen>> = claim
        .evidence
        .iter()
        .map(|e| evidence::current(context.workspace, context.catalog, context.report, e))
        .collect();
    let mut reasons = Vec::new();
    let (anchor, text) = match locate(manuscript, all, &claim.claim_id) {
        Ok(place) => {
            let body = &place.source.text[place.from..place.to];
            (
                json!({
                    "status": "resolved", "path": place.source.path,
                    "line": line_of(&place.source.text, place.from),
                    "endLine": line_of(&place.source.text, place.to),
                    "section": manuscript.section(&place.source.path, place.from),
                    "quote": normalized(body),
                }),
                Some(text_hash(&normalized(body))),
            )
        }
        Err((reason, found)) => {
            reasons.push(format!("the link to the text is {reason}"));
            (
                json!({
                    "status": "unresolved", "reason": reason, "path": claim.anchor.path,
                    "quote": claim.anchor.quote, "markers": found,
                    "candidates": candidates(manuscript, &claim.anchor.quote),
                }),
                None,
            )
        }
    };

    let (mut missing, mut conflict, mut updated, mut changed) = (false, false, false, false);
    for ((wanted, now), before) in
        claim
            .evidence
            .iter()
            .zip(&current)
            .zip(claim.evidence.iter().map(|e| {
                base.evidence
                    .iter()
                    .find(|s| s.artifact_id == e.artifact_id && s.value_name == e.value_name)
            }))
    {
        let id = &wanted.artifact_id;
        let Some(now) = now else {
            missing = true;
            reasons.push(match &wanted.value_name {
                Some(name) => format!("{id} no longer provides {name}"),
                None => format!("{id} is missing"),
            });
            continue;
        };
        match context.report.artifacts.get(id).map(|s| s.state) {
            Some(ws::State::Conflict) => {
                conflict = true;
                reasons.push(format!("{id} is in conflict"));
            }
            Some(ws::State::Stale | ws::State::Failed | ws::State::Processing) => {
                changed = true;
                reasons.push(format!("{id} is out of date"));
            }
            _ => {}
        }
        match before {
            Some(before) if before.content_hash == now.content_hash => {}
            // The file changed but the linked number did not.
            Some(before)
                if now.value_name.is_some()
                    && (&before.value, &before.uncertainty, &before.unit)
                        == (&now.value, &now.uncertainty, &now.unit) =>
            {
                updated = true;
            }
            _ => {
                changed = true;
                reasons.push(match &wanted.value_name {
                    Some(name) => format!("{name} of {id} changed"),
                    None => format!("{id} changed"),
                });
            }
        }
    }
    if text.is_some() && base.text.is_some() && text != base.text {
        changed = true;
        reasons.push("the text of the claim changed".into());
    }
    let state = if missing {
        "evidenceMissing"
    } else if conflict {
        "evidenceConflict"
    } else if changed || text.is_none() {
        "reviewRequired"
    } else if updated {
        "automaticallyUpdated"
    } else if reviewed.is_some() {
        "reviewed"
    } else {
        "unchanged"
    };
    let now = (text.is_some() && !missing).then(|| ws::Snapshot {
        text,
        evidence: current.iter().flatten().cloned().collect(),
        extra: Default::default(),
    });
    Assessed {
        state,
        reasons,
        anchor,
        now,
        current,
    }
}

/// The latest review of each claim.
fn reviews(workspace: &ws::Workspace) -> ws::Result<BTreeMap<String, ws::AuditEvent>> {
    let mut out = BTreeMap::new();
    for event in workspace.events()?.0 {
        if event.kind == "review" && event.reviewed.is_some() {
            if let Some(claim) = event.claim_id.clone() {
                out.insert(claim, event);
            }
        }
    }
    Ok(out)
}

fn describe(
    context: &Context<'_>,
    manuscript: &Manuscript,
    all: &[Marker],
    claim: &ws::Claim,
    review: Option<&ws::AuditEvent>,
) -> Value {
    let reviewed = review.and_then(|r| r.reviewed.as_ref());
    let found = assess(context, manuscript, all, claim, reviewed);
    let base = reviewed.unwrap_or(&claim.baseline);
    let evidence: Vec<Value> = claim
        .evidence
        .iter()
        .zip(&found.current)
        .map(|(e, now)| {
            let before = base
                .evidence
                .iter()
                .find(|s| s.artifact_id == e.artifact_id && s.value_name == e.value_name);
            json!({
                "artifactId": e.artifact_id, "valueName": e.value_name,
                "previous": before, "current": now,
            })
        })
        .collect();
    json!({
        "claimId": claim.claim_id, "note": claim.note, "createdAt": claim.created_at,
        "evidence": evidence, "anchor": found.anchor, "state": found.state,
        "reasons": found.reasons, "reviewedAt": review.map(|r| &r.at),
        "stateHash": found.now.as_ref().map(state_hash),
    })
}

pub(crate) fn list(context: &Context<'_>, manuscript: &Manuscript) -> ws::Result<Vec<Value>> {
    let all = markers(manuscript);
    let reviews = reviews(context.workspace)?;
    Ok(context
        .workspace
        .claims()?
        .0
        .iter()
        .map(|c| {
            let review = reviews.get(&c.value.claim_id);
            describe(context, manuscript, &all, &c.value, review)
        })
        .collect())
}

/// An insertion or removal, in UTF-16 units of the text it was computed from.
fn edit(source: &Source, from: usize, to: usize, text: String) -> Value {
    let units = |at: usize| source.text[..at].encode_utf16().count();
    json!({ "path": source.path, "from": units(from), "to": units(to), "text": text })
}

/// The byte offset of a UTF-16 offset.
fn byte_at(text: &str, units: usize) -> Option<usize> {
    let mut seen = 0;
    for (i, c) in text.char_indices() {
        if seen >= units {
            return (seen == units).then_some(i);
        }
        seen += c.len_utf16();
    }
    (seen == units).then_some(text.len())
}

fn invalid(message: impl Into<String>) -> ws::Error {
    ws::Error {
        code: ws::Code::InvalidInput,
        message: message.into(),
    }
}

fn failure(code: ws::Code, message: impl Into<String>) -> ws::Error {
    ws::Error {
        code,
        message: message.into(),
    }
}

#[derive(Deserialize)]
pub(crate) struct Selection {
    path: String,
    from: usize,
    to: usize,
}

/// The marker insertions around a selection and the normalized text inside.
fn mark(
    manuscript: &Manuscript,
    id: &str,
    selection: &Selection,
) -> ws::Result<(Vec<(usize, String)>, String)> {
    let source = manuscript
        .file(&selection.path)
        .ok_or_else(|| invalid("claims are marked in the LaTeX files of the workspace"))?;
    let text = &source.text;
    let (Some(from), Some(to)) = (byte_at(text, selection.from), byte_at(text, selection.to))
    else {
        return Err(invalid("the selection is outside the text"));
    };
    if from >= to || text[from..to].trim().is_empty() {
        return Err(invalid("select the text of the claim"));
    }
    let chosen = &text[from..to];
    let from = from + (chosen.len() - chosen.trim_start().len());
    let mut to = from + text[from..to].trim_end().len();
    let mut from = from;
    // A whole float is marked inside, so that the markers move with it.
    if let Some((start, end)) = float_body(&text[from..to]) {
        let inner = &text[from + start..from + end];
        to = from + start + inner.trim_end().len();
        from += start + (inner.len() - inner.trim_start().len());
    }
    let spaced = |c: Option<char>| c.is_none_or(char::is_whitespace);
    if !spaced(text[..from].chars().next_back()) || !spaced(text[to..].chars().next()) {
        return Err(invalid(
            "a claim starts and ends at a space or line break, so that the markers change nothing",
        ));
    }
    let masked = uncommented(text);
    let commented = |at: usize| masked.as_bytes()[at] == b' ' && text.as_bytes()[at] != b' ';
    let in_comment = commented(from) || commented(to - 1);
    let verbatim = environments(&source.masked, &VERBATIM)
        .iter()
        .any(|(a, b)| from < *b && to > *a);
    if in_comment || verbatim {
        return Err(invalid("a claim cannot lie in a comment or verbatim text"));
    }
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let line_start = text[..from].rfind('\n').map_or(0, |n| n + 1);
    let begin_at = match text[line_start..from].trim().is_empty() {
        true => line_start,
        false => from,
    };
    let rest = text[to..].split(['\r', '\n']).next().unwrap_or_default();
    // A comment eats its line break, so the space before it stands in for it.
    let close = match rest.is_empty() {
        true => format!(" {END}{id}"),
        false => format!(" {END}{id}{eol}"),
    };
    let edits = vec![(begin_at, format!("{BEGIN}{id}{eol}")), (to, close)];
    Ok((edits, normalized(&text[from..to])))
}

/// The ranges that take a claim's markers out of one file again.
fn unmark(source: &Source, mine: &[&Marker]) -> Vec<(usize, usize)> {
    mine.iter()
        .map(|m| {
            let before = &source.text[..m.at];
            let line_start = before.rfind('\n').map_or(0, |n| n + 1);
            if source.text[line_start..m.at].trim().is_empty() {
                (line_start, m.end)
            } else if m.begin {
                // Put into a line: the space before it was there already.
                (m.at, m.end)
            } else {
                let start = before.trim_end_matches([' ', '\t']).len();
                // A line that goes on with a space was split off by the marker.
                let split = source.text[m.end..].starts_with([' ', '\t']);
                let line = source.text[m.at..m.end].trim_end_matches(['\r', '\n']);
                (start, if split { m.end } else { m.at + line.len() })
            }
        })
        .collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ref {
    artifact_id: String,
    #[serde(default)]
    value_name: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct Create {
    #[serde(flatten)]
    selection: Selection,
    evidence: Vec<Ref>,
    #[serde(default)]
    note: Option<String>,
}

/// Links selected text to evidence. The claim is saved; the returned edits put
/// the markers into the manuscript and are for the editor to apply.
pub(crate) fn create(context: &Context<'_>, a: Create) -> ws::Result<Value> {
    let manuscript = Manuscript::read(context.workspace, context.catalog, &context.buffers);
    let mut seen = BTreeSet::new();
    let refs: Vec<ws::Evidence> = a
        .evidence
        .into_iter()
        .filter(|r| seen.insert((r.artifact_id.clone(), r.value_name.clone())))
        .map(|r| ws::Evidence {
            artifact_id: r.artifact_id,
            value_name: r.value_name,
            extra: Default::default(),
        })
        .collect();
    let mut current = Vec::new();
    for e in &refs {
        let found = evidence::current(context.workspace, context.catalog, context.report, e);
        current.push(found.ok_or_else(|| {
            failure(
                ws::Code::NotFound,
                format!("{} or its value does not exist", e.artifact_id),
            )
        })?);
    }
    let anchor = ws::Anchor {
        path: a.selection.path.clone(),
        quote: String::new(),
        extra: Default::default(),
    };
    let baseline = ws::Snapshot {
        text: None,
        evidence: current,
        extra: Default::default(),
    };
    let mut claim = ws::Claim::new(refs, anchor, baseline);
    let (edits, quote) = mark(&manuscript, &claim.claim_id, &a.selection)?;
    claim.baseline.text = Some(text_hash(&quote));
    claim.anchor.quote = quote.chars().take(4000).collect();
    claim.note = a.note;
    context.workspace.save_claim(&claim, None)?;
    record(context.workspace, "claimCreated", &claim.claim_id)?;
    let source = manuscript
        .file(&a.selection.path)
        .ok_or_else(|| invalid("no file"))?;
    let edits: Vec<Value> = edits
        .into_iter()
        .map(|(at, text)| edit(source, at, at, text))
        .collect();
    Ok(json!({ "claimId": claim.claim_id, "edits": edits }))
}

fn record(workspace: &ws::Workspace, kind: &str, claim: &str) -> ws::Result<()> {
    let mut event = ws::AuditEvent::new(kind);
    event.claim_id = Some(claim.into());
    workspace.append_event(&event)
}

fn stored(context: &Context<'_>, id: &str) -> ws::Result<ws::Versioned<ws::Claim>> {
    context
        .workspace
        .claim(id)?
        .ok_or_else(|| failure(ws::Code::NotFound, format!("no claim {id:?}")))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Reanchor {
    claim_id: String,
    #[serde(flatten)]
    selection: Selection,
}

/// Puts a claim's markers around newly selected text. Its review state is kept,
/// so different text asks for review.
pub(crate) fn reanchor(context: &Context<'_>, a: Reanchor) -> ws::Result<Value> {
    let found = stored(context, &a.claim_id)?;
    let manuscript = Manuscript::read(context.workspace, context.catalog, &context.buffers);
    let all = markers(&manuscript);
    let mine: Vec<&Marker> = all.iter().filter(|m| m.id == a.claim_id).collect();
    let elsewhere = mine
        .iter()
        .find(|m| manuscript.files[m.file].path != a.selection.path);
    if let Some(other) = elsewhere {
        let source = &manuscript.files[other.file];
        return Err(failure(
            ws::Code::Conflict,
            format!(
                "remove the old marker at {}:{} first",
                source.path,
                line_of(&source.text, other.at)
            ),
        ));
    }
    let (edits, quote) = mark(&manuscript, &a.claim_id, &a.selection)?;
    let source = manuscript
        .file(&a.selection.path)
        .ok_or_else(|| invalid("no file"))?;
    let removed = unmark(source, &mine);
    if edits
        .iter()
        .any(|(at, _)| removed.iter().any(|(a, b)| a < at && at < b))
    {
        return Err(invalid(
            "select text that does not cut through the old markers",
        ));
    }
    let edits: Vec<Value> = removed
        .into_iter()
        .map(|(from, to)| edit(source, from, to, String::new()))
        .chain(
            edits
                .into_iter()
                .map(|(at, text)| edit(source, at, at, text)),
        )
        .collect();
    let mut claim = found.value;
    claim.anchor.path = a.selection.path;
    claim.anchor.quote = quote.chars().take(4000).collect();
    context
        .workspace
        .save_claim(&claim, Some(&found.revision))?;
    record(context.workspace, "claimReanchored", &claim.claim_id)?;
    Ok(json!({ "claimId": claim.claim_id, "edits": edits }))
}

/// Deletes a claim; the edits take its markers out of the manuscript.
pub(crate) fn remove(context: &Context<'_>, id: &str) -> ws::Result<Value> {
    let found = stored(context, id)?;
    let manuscript = Manuscript::read(context.workspace, context.catalog, &context.buffers);
    let all = markers(&manuscript);
    let mut edits = Vec::new();
    for (i, source) in manuscript.files.iter().enumerate() {
        let mine: Vec<&Marker> = all.iter().filter(|m| m.id == id && m.file == i).collect();
        edits.extend(
            unmark(source, &mine)
                .into_iter()
                .map(|(from, to)| edit(source, from, to, String::new())),
        );
    }
    context.workspace.remove_claim(id, &found.revision)?;
    record(context.workspace, "claimRemoved", id)?;
    Ok(json!({ "claimId": id, "edits": edits }))
}

/// The user's statement that the claim holds for the evidence they were shown.
pub(crate) fn review(context: &Context<'_>, id: &str, seen: &str) -> ws::Result<Value> {
    let claim = stored(context, id)?.value;
    let manuscript = Manuscript::read(context.workspace, context.catalog, &context.buffers);
    let all = markers(&manuscript);
    let found = assess(context, &manuscript, &all, &claim, None);
    if found.state == "evidenceConflict" {
        return Err(failure(ws::Code::Conflict, "the evidence is in conflict"));
    }
    let now = found.now.ok_or_else(|| {
        failure(
            ws::Code::Conflict,
            "a claim whose text or evidence cannot be found cannot be reviewed",
        )
    })?;
    if state_hash(&now) != seen {
        return Err(failure(
            ws::Code::Conflict,
            "the text or evidence changed since it was shown; look again",
        ));
    }
    let mut event = ws::AuditEvent::new("review");
    event.claim_id = Some(id.into());
    event.reviewed = Some(now);
    context.workspace.append_event(&event)?;
    Ok(describe(context, &manuscript, &all, &claim, Some(&event)))
}
