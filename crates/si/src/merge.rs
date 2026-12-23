//! The marked regions of the document, and the S-numbering of its labels.

use litcius_impact::latex::{commands, uncommented};
use litcius_workspace as ws;

use crate::{facts::Rendered, Plan};

const BEGIN: &str = "% litcius:si begin ";
const END: &str = "% litcius:si end ";
const TAIL: &str = "% litcius:si end-of-sections";

struct Block {
    id: String,
    /// Hash of the body as it was generated.
    recorded: String,
    body: String,
    /// The user's text after the region.
    after: String,
}

pub(crate) struct State {
    pub id: String,
    pub kind: String,
    /// `new`, `current`, `outdated`, `edited` or `orphaned`.
    pub state: &'static str,
    pub user_text: bool,
}

pub(crate) struct Merged {
    pub text: String,
    pub sections: Vec<State>,
}

fn hash(body: &str) -> String {
    let normal = body.replace("\r\n", "\n");
    ws::hash_bytes(normal.trim_end().as_bytes())[7..23].to_string()
}

fn parse(text: &str) -> Result<(String, Vec<Block>, String), String> {
    let (mut head, mut tail) = (String::new(), String::new());
    let mut blocks: Vec<Block> = Vec::new();
    let mut open: Option<Block> = None;
    for line in text.split_inclusive('\n') {
        let marker = line.trim();
        if !tail.is_empty() {
            tail.push_str(line);
        } else if let Some(mut block) = open.take() {
            if marker.strip_prefix(END) == Some(&block.id) {
                blocks.push(block);
            } else if marker.starts_with(BEGIN) {
                return Err(format!("the region {} is not closed", block.id));
            } else {
                block.body.push_str(line);
                open = Some(block);
            }
        } else if let Some(rest) = marker.strip_prefix(BEGIN) {
            let (id, recorded) = rest.split_once(' ').unwrap_or((rest, ""));
            if blocks.iter().any(|b| b.id == id) {
                return Err(format!("the region {id} appears twice"));
            }
            open = Some(Block {
                id: id.into(),
                recorded: recorded.into(),
                body: String::new(),
                after: String::new(),
            });
        } else if marker == TAIL || (!blocks.is_empty() && marker.starts_with("\\end{document}")) {
            tail.push_str(line);
        } else {
            match blocks.last_mut() {
                Some(block) => block.after.push_str(line),
                None => head.push_str(line),
            }
        }
    }
    match open {
        Some(block) => Err(format!("the region {} is not closed", block.id)),
        None => Ok((head, blocks, tail)),
    }
}

/// A document with no regions yet: the preamble is the user's from now on.
fn skeleton(plan: &Plan, sections: &[Rendered]) -> (String, String) {
    let korean = sections.iter().any(|s| {
        s.body
            .chars()
            .any(|c| ('\u{ac00}'..='\u{d7a3}').contains(&c))
    });
    let mut head = String::from(
        "\\documentclass[11pt]{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage[T1]{fontenc}\n",
    );
    if korean {
        head.push_str("\\usepackage{kotex}\n");
    }
    head.push_str(
        "\\usepackage[margin=2.5cm]{geometry}\n\\usepackage{graphicx,booktabs,url}\n\
         \\renewcommand{\\thesection}{S\\arabic{section}}\n\
         \\renewcommand{\\thefigure}{S\\arabic{figure}}\n\
         \\renewcommand{\\thetable}{S\\arabic{table}}\n\
         \\renewcommand{\\theequation}{S\\arabic{equation}}\n\
         \\begin{document}\n",
    );
    let title = crate::facts::escape(plan.title.as_deref().unwrap_or("Supporting Information"));
    head.push_str(&format!(
        "\\begin{{center}}\\Large\\bfseries {title}\\end{{center}}\n\n"
    ));
    (head, format!("{TAIL}\n\\end{{document}}\n"))
}

pub(crate) fn merge(
    existing: Option<&str>,
    plan: &Plan,
    sections: &[Rendered],
    overwrite: &[String],
) -> Result<Merged, String> {
    let (mut head, mut blocks, mut tail) = match existing {
        Some(text) => parse(text)?,
        None => Default::default(),
    };
    if existing.is_none() {
        (head, tail) = skeleton(plan, sections);
    }
    let mut text = head;
    let mut states = Vec::new();
    let mut push = |text: &mut String, b: &Block, kind: &str, state: &'static str| {
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(&format!("{BEGIN}{} {}\n", b.id, b.recorded));
        text.push_str(&b.body);
        if !b.body.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(&format!("{END}{}\n{}", b.id, b.after));
        states.push(State {
            id: b.id.clone(),
            kind: kind.into(),
            state,
            user_text: !uncommented(&b.after).trim().is_empty(),
        });
    };
    for section in sections {
        let found = blocks.iter().position(|b| b.id == section.id);
        let new = hash(&section.body);
        let (block, state) = match found.map(|i| blocks.remove(i)) {
            Some(mut old) => {
                let now = hash(&old.body);
                if now != old.recorded && now != new && !overwrite.contains(&section.id) {
                    (old, "edited")
                } else {
                    let state = if now == new { "current" } else { "outdated" };
                    old.body = section.body.clone();
                    old.recorded = new;
                    (old, state)
                }
            }
            None => (
                Block {
                    id: section.id.clone(),
                    recorded: new,
                    body: section.body.clone(),
                    after: "\n".into(),
                },
                "new",
            ),
        };
        push(&mut text, &block, &section.kind, state);
    }
    // Regions no longer wanted go only if nothing of the user's goes with them.
    for block in blocks {
        let edited = hash(&block.body) != block.recorded;
        if edited || !block.after.trim().is_empty() {
            push(&mut text, &block, "", "orphaned");
        }
    }
    if !text.ends_with('\n') {
        text.push('\n');
    }
    text.push_str(&tail);
    Ok(Merged {
        text,
        sections: states,
    })
}

/// Every `si:` label of the document with its number, counted in order.
pub(crate) fn labels(text: &str) -> Vec<(String, String, &'static str)> {
    // Tables that bring their own float are announced by a comment.
    let announced: String = text
        .lines()
        .map(|l| match l.trim().strip_prefix("% litcius:si table ") {
            Some(label) => format!("\\begin{{table}}\\label{{{label}}}\\end{{table}}\n"),
            None => format!("{l}\n"),
        })
        .collect();
    let masked = uncommented(&announced);
    let (mut section, mut figure, mut table) = (0, 0, 0);
    let mut float: Option<(&'static str, usize)> = None;
    let mut out = Vec::new();
    for command in commands(&masked) {
        let argument = command.argument.unwrap_or_default();
        match (command.name, argument.trim_end_matches('*')) {
            ("section", _) if !masked[command.from..].starts_with("\\section*") => section += 1,
            ("begin", "figure") => {
                figure += 1;
                float = Some(("figure", figure));
            }
            ("begin", "table") => {
                table += 1;
                float = Some(("table", table));
            }
            ("end", "figure" | "table") => float = None,
            ("label", _) if argument.starts_with("si:") => {
                let (kind, number) = float.unwrap_or(("section", section));
                out.push((argument.to_string(), format!("S{number}"), kind));
            }
            _ => {}
        }
    }
    out
}

/// What the manuscript inputs to write `\siref{si:...}`.
pub(crate) fn references_file(document: &str) -> String {
    let mut out = String::from(
        "% Generated by Litcius from the Supporting Information. Do not edit.\n\
         \\providecommand{\\siref}[1]{\\ifcsname siref@#1\\endcsname\\csname siref@#1\\endcsname\
         \\else\\textbf{??}\\fi}\n",
    );
    for (label, number, _) in labels(document) {
        if !label.contains(['\\', '{', '}', '%', '#']) {
            out.push_str(&format!(
                "\\expandafter\\def\\csname siref@{label}\\endcsname{{{number}}}\n"
            ));
        }
    }
    out
}
