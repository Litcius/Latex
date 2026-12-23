//! The LaTeX files of a workspace: which sections they belong to and where they
//! use artifacts.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use litcius_workspace::{self as ws, Document};
use serde::Serialize;

use crate::latex::{self, commands, line_of, uncommented};

const MAX_FILES: usize = 1000;
const MAX_TEXT: u64 = 4 << 20;
const MAX_DEPTH: usize = 12;

pub(crate) struct Source {
    pub path: String,
    pub text: String,
    pub masked: String,
}

/// One place where the manuscript depends on an artifact.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Occurrence {
    pub artifact_id: String,
    pub file: String,
    pub line: usize,
    /// `input`, `figure`, `macro`, `caption` or `reference`.
    pub kind: &'static str,
    /// The command as written.
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
}

pub(crate) struct Manuscript {
    pub files: Vec<Source>,
    /// Per file, the section in force from each offset on.
    sections: HashMap<String, Vec<(usize, Option<String>)>>,
}

fn walk(root: &Path, rel: &str, depth: usize, skip: &BTreeSet<String>, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(root.join(rel)) else {
        return;
    };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let child = match rel {
            "" => name.clone(),
            _ => format!("{rel}/{name}"),
        };
        if name.starts_with('.') || skip.contains(&ws::fold(&child)) || out.len() >= MAX_FILES {
            continue;
        }
        // Links are neither files nor folders here, so none is followed.
        if kind.is_dir() && depth < MAX_DEPTH {
            walk(root, &child, depth + 1, skip, out);
        } else if kind.is_file() && (name.ends_with(".tex") || name.ends_with(".ltx")) {
            out.push(child);
        }
    }
}

/// `arg` as written in `from`, resolved to the first candidate `known` accepts.
pub(crate) fn resolve(from: &str, arg: &str, known: impl Fn(&str) -> bool) -> Option<String> {
    let arg = arg.trim().trim_matches('"');
    let arg = arg.strip_prefix("./").unwrap_or(arg);
    let arg = arg.strip_prefix("linked/").unwrap_or(arg);
    let mut folders = vec![String::new()];
    let mut folder = from;
    while let Some((parent, _)) = folder.rsplit_once('/') {
        folders.push(format!("{parent}/"));
        folder = parent;
    }
    folders
        .iter()
        .flat_map(|f| {
            let base = format!("{f}{arg}");
            let tex = format!("{base}.tex");
            [base, tex]
        })
        .find(|p| known(p))
}

fn section_name(command: &str) -> Option<usize> {
    ["part", "chapter", "section", "subsection", "subsubsection"]
        .iter()
        .position(|n| *n == command)
}

#[derive(Default)]
struct Numbering {
    counters: [usize; 5],
    current: Option<String>,
}

impl Numbering {
    fn enter(&mut self, level: usize, starred: bool, title: &str) {
        let title = latex::normalized(title);
        if starred {
            self.current = Some(title);
            return;
        }
        self.counters[level] += 1;
        self.counters[level + 1..].fill(0);
        // Parts do not prefix the numbers below them.
        let first = self.counters[1..=level.max(1)]
            .iter()
            .position(|c| *c > 0)
            .map_or(level, |i| i + 1);
        let number = match level {
            0 => format!("Part {}", self.counters[0]),
            _ => self.counters[first..=level]
                .iter()
                .map(usize::to_string)
                .collect::<Vec<_>>()
                .join("."),
        };
        self.current = Some(format!("{number} {title}"));
    }
}

impl Manuscript {
    /// Reads every `.tex` file but the generated ones; `buffers` holds unsaved
    /// editor contents by workspace path.
    pub(crate) fn read(
        workspace: &ws::Workspace,
        catalog: &ws::Catalog,
        buffers: &BTreeMap<String, String>,
    ) -> Manuscript {
        let dirs = &workspace.config().directories;
        let generated: BTreeSet<String> = catalog
            .artifacts
            .values()
            .filter(|m| m.value.artifact_type != "manuscript")
            .map(|m| ws::fold(&m.value.path))
            .chain([ws::fold(&dirs.snapshots), "linked".into()])
            .collect();
        let mut paths = Vec::new();
        walk(workspace.root(), "", 0, &generated, &mut paths);
        let files: Vec<Source> = paths
            .into_iter()
            .filter_map(|path| {
                let text = match buffers.get(&path) {
                    Some(text) => text.clone(),
                    None => {
                        let file = workspace.resolve(&path).ok()?;
                        if std::fs::metadata(&file).ok()?.len() > MAX_TEXT {
                            return None;
                        }
                        String::from_utf8(std::fs::read(file).ok()?).ok()?
                    }
                };
                let masked = uncommented(&text);
                Some(Source { path, text, masked })
            })
            .collect();
        let mut manuscript = Manuscript {
            files,
            sections: HashMap::new(),
        };
        manuscript.number();
        manuscript
    }

    pub(crate) fn file(&self, path: &str) -> Option<&Source> {
        self.files.iter().find(|f| f.path == path)
    }

    /// Walks the documents, following `\input`, to number their sections.
    fn number(&mut self) {
        let mut sections = HashMap::new();
        let is_root = |f: &&Source| f.masked.contains("\\documentclass");
        let roots = self.files.iter().filter(is_root);
        for root in roots {
            self.visit(root, &mut Numbering::default(), &mut sections, 0);
        }
        for file in &self.files {
            if !sections.contains_key(&file.path) {
                self.visit(file, &mut Numbering::default(), &mut sections, 0);
            }
        }
        self.sections = sections;
    }

    fn visit(
        &self,
        file: &Source,
        numbering: &mut Numbering,
        sections: &mut HashMap<String, Vec<(usize, Option<String>)>>,
        depth: usize,
    ) {
        if depth > MAX_DEPTH || sections.contains_key(&file.path) {
            return;
        }
        sections.insert(file.path.clone(), Vec::new());
        let mut marks = vec![(0, numbering.current.clone())];
        for c in commands(&file.masked) {
            if let Some(level) = section_name(c.name) {
                // The title may hold braces, and a short title may come first.
                let after = c.from + 1 + c.name.len();
                let starred = file.masked[after..].starts_with('*');
                if let Some((open, end)) = latex::group(&file.masked, after) {
                    numbering.enter(level, starred, &file.text[open + 1..end - 1]);
                    marks.push((c.from, numbering.current.clone()));
                }
            } else if matches!(c.name, "input" | "include" | "subfile") {
                let child = c.argument.and_then(|a| {
                    let path = resolve(&file.path, a, |p| self.file(p).is_some())?;
                    self.file(&path)
                });
                if let Some(child) = child {
                    self.visit(child, numbering, sections, depth + 1);
                    marks.push((c.to, numbering.current.clone()));
                }
            }
        }
        sections.insert(file.path.clone(), marks);
    }

    pub(crate) fn section(&self, path: &str, at: usize) -> Option<String> {
        let marks = self.sections.get(path)?;
        marks.iter().rev().find(|(from, _)| *from <= at)?.1.clone()
    }

    /// Where the manuscript inputs, shows, cites by macro or refers to the
    /// artifacts. Only what is written explicitly is found.
    pub(crate) fn occurrences(
        &self,
        workspace: &ws::Workspace,
        catalog: &ws::Catalog,
    ) -> Vec<Occurrence> {
        let mut by_path: HashMap<String, &str> = HashMap::new();
        let mut by_stem: HashMap<String, BTreeSet<&str>> = HashMap::new();
        // Macro name (with its suffixes) to the value set that defines it.
        let mut macros: HashMap<String, &str> = HashMap::new();
        for (id, m) in &catalog.artifacts {
            let path = ws::fold(&m.value.path);
            if let Some((stem, _)) = path.rsplit_once('.') {
                by_stem.entry(stem.into()).or_default().insert(id);
            }
            if path.ends_with(".values.json") {
                let set = workspace
                    .resolve(&m.value.path)
                    .ok()
                    .and_then(|p| std::fs::read(p).ok())
                    .and_then(|b| ws::ValueSet::from_json(&b).ok());
                for name in set.iter().flat_map(ws::ValueSet::macro_names) {
                    macros.insert(name, id);
                }
            }
            by_path.insert(path, id);
        }
        let owner = |from: &str, arg: &str| -> Option<String> {
            let known = |p: &str| by_path.contains_key(&ws::fold(p));
            if let Some(path) = resolve(from, arg, known) {
                return Some(by_path[&ws::fold(&path)].to_string());
            }
            // Without an extension, only if one artifact could be meant.
            let only = |p: &str| by_stem.get(&ws::fold(p)).is_some_and(|s| s.len() == 1);
            let path = resolve(from, arg, only)?;
            by_stem[&ws::fold(&path)].first().map(|id| id.to_string())
        };

        let mut out = Vec::new();
        let mut labels: HashMap<String, BTreeSet<String>> = HashMap::new();
        for file in &self.files {
            let found = commands(&file.masked);
            let floats = latex::environments(&file.masked, &["figure", "table", "subfigure"]);
            let captions: Vec<(usize, usize)> = found
                .iter()
                .filter(|c| c.name == "caption")
                .filter_map(|c| latex::group(&file.masked, c.from))
                .collect();
            for c in &found {
                let (artifact, kind) = match c.name {
                    "input" | "include" => (c.argument.and_then(|a| owner(&file.path, a)), "input"),
                    "includegraphics" => (c.argument.and_then(|a| owner(&file.path, a)), "figure"),
                    name => {
                        let inside = captions.iter().any(|(a, b)| (*a..*b).contains(&c.from));
                        let kind = if inside { "caption" } else { "macro" };
                        (macros.get(name).map(|id| id.to_string()), kind)
                    }
                };
                let Some(artifact) = artifact else { continue };
                if kind == "input" || kind == "figure" {
                    // Labels of the float around it, or in an inputted table.
                    let around = floats
                        .iter()
                        .filter(|(a, b)| (*a..*b).contains(&c.from))
                        .min_by_key(|(a, b)| b - a);
                    let mut texts = Vec::new();
                    if let Some((a, b)) = around {
                        texts.push(file.masked[*a..*b].to_string());
                    }
                    let inputted = catalog.artifacts.get(&artifact);
                    if let Some(m) = inputted.filter(|m| m.value.path.ends_with(".tex")) {
                        let text = workspace
                            .resolve(&m.value.path)
                            .ok()
                            .and_then(|p| std::fs::read_to_string(p).ok());
                        texts.extend(text.map(|t| uncommented(&t)));
                    }
                    for text in &texts {
                        for label in commands(text).iter().filter(|c| c.name == "label") {
                            if let Some(label) = label.argument {
                                labels
                                    .entry(label.trim().into())
                                    .or_default()
                                    .insert(artifact.clone());
                            }
                        }
                    }
                }
                out.push(self.occurrence(file, c.from, c.to, artifact, kind));
            }
        }
        for file in &self.files {
            for c in commands(&file.masked) {
                if !["ref", "eqref", "pageref", "autoref", "cref", "Cref"].contains(&c.name) {
                    continue;
                }
                for label in c.argument.unwrap_or_default().split(',') {
                    for artifact in labels.get(label.trim()).into_iter().flatten() {
                        let artifact = artifact.clone();
                        out.push(self.occurrence(file, c.from, c.to, artifact, "reference"));
                    }
                }
            }
        }
        out.sort_by(|a, b| {
            (&a.file, a.line, &a.artifact_id).cmp(&(&b.file, b.line, &b.artifact_id))
        });
        out
    }

    fn occurrence(
        &self,
        file: &Source,
        from: usize,
        to: usize,
        artifact_id: String,
        kind: &'static str,
    ) -> Occurrence {
        Occurrence {
            artifact_id,
            file: file.path.clone(),
            line: line_of(&file.text, from),
            kind,
            text: file.text[from..to].chars().take(200).collect(),
            section: self.section(&file.path, from),
        }
    }
}
