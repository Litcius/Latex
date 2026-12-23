//! What the workspace records, written as LaTeX. Nothing is inferred: a missing
//! fact becomes a gap and a comment, never a sentence.

use std::collections::{BTreeMap, BTreeSet};

use litcius_impact::latex::{commands, uncommented};
use litcius_workspace as ws;
use serde::Serialize;
use serde_json::{json, Value};

use crate::{merge, read, Plan, Section, ARTIFACT, REFS_ARTIFACT};

const MAX_ROWS: usize = 100;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Gap {
    pub section: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artifact_id: Option<String>,
    /// The missing fact, such as `equipment` or `unit`.
    pub missing: String,
    pub message: String,
    /// The user wrote something after the section, which may cover it.
    pub user_text: bool,
}

pub(crate) struct Rendered {
    pub id: String,
    pub kind: String,
    pub body: String,
}

pub(crate) struct Facts {
    pub sections: Vec<Rendered>,
    pub gaps: Vec<Gap>,
    /// Artifacts the document is made from.
    pub sources: Vec<String>,
    /// Sources that are not current.
    pub outdated: Vec<Value>,
}

pub(crate) fn escape(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars().take(2000) {
        match c {
            '\\' => out.push_str("\\textbackslash{}"),
            '&' | '%' | '$' | '#' | '_' | '{' | '}' => {
                out.push('\\');
                out.push(c);
            }
            '~' => out.push_str("\\textasciitilde{}"),
            '^' => out.push_str("\\textasciicircum{}"),
            c if c.is_control() => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

/// Whether a path or hash can stand in `\path` or `\includegraphics`.
fn safe(path: &str) -> bool {
    !path.contains(['%', '#', '{', '}', '\\', '^', '~', '$', '"'])
}

fn path(text: &str) -> String {
    if safe(text) {
        format!("\\path{{{text}}}")
    } else {
        escape(text)
    }
}

/// A recorded value in words.
fn value(v: &Value) -> String {
    match v {
        Value::String(s) => escape(s),
        Value::Array(list) => list.iter().map(value).collect::<Vec<_>>().join("; "),
        Value::Object(map) => map
            .iter()
            .map(|(k, v)| format!("{}: {}", escape(k), value(v)))
            .collect::<Vec<_>>()
            .join(", "),
        other => other.to_string(),
    }
}

fn items(list: &[String]) -> String {
    if list.is_empty() {
        return String::new();
    }
    let lines: String = list.iter().map(|l| format!("\\item {l}\n")).collect();
    format!("\\begin{{itemize}}\n{lines}\\end{{itemize}}\n")
}

struct Context<'a> {
    workspace: &'a ws::Workspace,
    artifacts: BTreeMap<String, ws::Manifest>,
    gaps: Vec<Gap>,
    used: BTreeSet<String>,
}

impl Context<'_> {
    fn gap(&mut self, section: &str, artifact: Option<&str>, missing: &str, message: String) {
        self.gaps.push(Gap {
            section: section.into(),
            artifact_id: artifact.map(Into::into),
            missing: missing.into(),
            message,
            user_text: false,
        });
    }

    /// The JSON file of an artifact.
    fn document(&self, m: &ws::Manifest) -> Option<Value> {
        let text = read(self.workspace, &m.path).ok().flatten()?;
        serde_json::from_str(&text).ok()
    }

    fn metadata(&mut self, dataset: &str) -> Value {
        let id = format!("{dataset}-metadata");
        let Some(m) = self.artifacts.get(&id) else {
            return Value::Null;
        };
        let found = self.document(m).unwrap_or(Value::Null);
        self.used.insert(id);
        found
    }

    /// The artifacts of a section: those chosen, or all that fit its kind.
    fn chosen(
        &mut self,
        section: &Section,
        fits: impl Fn(&ws::Manifest) -> bool,
    ) -> Vec<ws::Manifest> {
        let list: Vec<ws::Manifest> = match &section.artifacts {
            None => self
                .artifacts
                .values()
                .filter(|m| fits(m))
                .cloned()
                .collect(),
            Some(ids) => ids
                .iter()
                .filter_map(|id| {
                    let found = self.artifacts.get(id).cloned();
                    if found.is_none() {
                        self.gap(
                            &section.id,
                            Some(id),
                            "artifact",
                            format!("{id} does not exist"),
                        );
                    }
                    found
                })
                .collect(),
        };
        self.used.extend(list.iter().map(|m| m.artifact_id.clone()));
        list
    }
}

fn name(m: &ws::Manifest) -> String {
    escape(m.name.as_deref().unwrap_or(&m.artifact_id))
}

fn is_dataset(m: &ws::Manifest) -> bool {
    ["rawDataset", "processedDataset"].contains(&m.artifact_type.as_str())
}

fn configured<'a>(m: &'a ws::Manifest, key: &str) -> Option<&'a Value> {
    m.generation.as_ref()?.configuration.as_ref()?.get(key)
}

fn experiment(c: &mut Context<'_>, s: &Section) -> String {
    let mut out = String::new();
    for m in c.chosen(s, |m| m.artifact_type == "rawDataset") {
        let metadata = c.metadata(&m.artifact_id);
        out.push_str(&format!("\\subsection*{{{}}}\n", name(&m)));
        let mut known = Vec::new();
        for (key, title) in [
            ("conditions", "Conditions"),
            ("equipment", "Equipment"),
            ("procedure", "Procedure"),
        ] {
            if metadata[key].is_null() {
                c.gap(
                    &s.id,
                    Some(&m.artifact_id),
                    key,
                    format!("{title} of {} are not recorded", m.artifact_id),
                );
                out.push_str(&format!("% To be completed: {key} are not recorded.\n"));
            } else {
                known.push(format!("{title}: {}", value(&metadata[key])));
            }
        }
        out.push_str(&items(&known));
    }
    out
}

fn datasets(c: &mut Context<'_>, s: &Section) -> String {
    let mut out = String::new();
    for m in c.chosen(s, is_dataset) {
        let metadata = c.metadata(&m.artifact_id);
        out.push_str(&format!("\\subsection*{{{}}}\n", name(&m)));
        if let Some(d) = metadata["description"].as_str() {
            out.push_str(&format!("{}\n\n", escape(d)));
        } else {
            let message = format!("{} has no description", m.artifact_id);
            c.gap(&s.id, Some(&m.artifact_id), "description", message);
        }
        let mut facts = vec![format!("File: {}", path(&m.path))];
        if let Some(hash) = &m.content_hash {
            facts.push(format!("Content: {}", path(hash)));
        }
        out.push_str(&items(&facts));
        let Some(columns) = metadata["columns"].as_object() else {
            let message = format!("the columns of {} are not described", m.artifact_id);
            c.gap(&s.id, Some(&m.artifact_id), "columns", message);
            continue;
        };
        out.push_str("\\begin{center}\n\\begin{tabular}{lll}\n\\toprule\nColumn & Unit & Description \\\\\n\\midrule\n");
        for (column, info) in columns.iter().take(MAX_ROWS) {
            let unit = info["unit"].as_str();
            if unit.is_none() {
                let message = format!("column {column} of {} has no unit", m.artifact_id);
                c.gap(&s.id, Some(&m.artifact_id), "unit", message);
            }
            out.push_str(&format!(
                "{} & {} & {} \\\\\n",
                escape(column),
                unit.map_or_else(|| "---".into(), escape),
                escape(info["description"].as_str().unwrap_or_default()),
            ));
        }
        out.push_str("\\bottomrule\n\\end{tabular}\n\\end{center}\n");
    }
    out
}

fn processing(c: &mut Context<'_>, s: &Section) -> String {
    let mut out = String::new();
    for m in c.chosen(s, |m| {
        m.artifact_type == "analysisConfiguration" && m.path.ends_with(".json")
    }) {
        let Some(steps) = c.document(&m).and_then(|d| d["steps"].as_array().cloned()) else {
            continue;
        };
        out.push_str(&format!("\\subsection*{{{}}}\n", name(&m)));
        let lines: Vec<String> = steps
            .iter()
            .filter_map(Value::as_object)
            .map(|step| {
                let parameters: Vec<String> = step
                    .iter()
                    .filter(|(k, _)| !["id", "op"].contains(&k.as_str()))
                    .map(|(k, v)| format!("{} = {}", escape(k), value(v)))
                    .collect();
                let op = escape(step.get("op").and_then(Value::as_str).unwrap_or("?"));
                format!("\\texttt{{{op}}}: {}", parameters.join("; "))
            })
            .collect();
        out.push_str(&items(&lines));
    }
    out
}

/// The entries of a values file as table rows, and whether any has no unit.
fn values(c: &Context<'_>, m: &ws::Manifest, uncertain_only: bool) -> Vec<String> {
    let entries = c.document(m).and_then(|d| d["values"].as_array().cloned());
    entries
        .unwrap_or_default()
        .iter()
        .filter(|v| !uncertain_only || !v["uncertainty"].is_null())
        .take(MAX_ROWS)
        .map(|v| {
            let cell = |key: &str| v[key].as_str().map_or_else(|| "---".into(), escape);
            format!(
                "{} & {} & {} & {} \\\\\n",
                cell("name"),
                cell("value"),
                cell("uncertainty"),
                cell("unit")
            )
        })
        .collect()
}

fn value_table(rows: &[String]) -> String {
    if rows.is_empty() {
        return String::new();
    }
    format!(
        "\\begin{{center}}\n\\begin{{tabular}}{{llll}}\n\\toprule\nQuantity & Value & Uncertainty & Unit \\\\\n\\midrule\n{}\\bottomrule\n\\end{{tabular}}\n\\end{{center}}\n",
        rows.concat()
    )
}

fn is_values(m: &ws::Manifest) -> bool {
    m.path.ends_with(".values.json")
}

fn analysis(c: &mut Context<'_>, s: &Section) -> String {
    let mut out = String::new();
    for m in c.chosen(s, |m| is_values(m) || m.artifact_type == "statisticalModel") {
        out.push_str(&format!("\\subsection*{{{}}}\n", name(&m)));
        let mut facts = Vec::new();
        match configured(&m, "method") {
            Some(method) => facts.push(format!("Method: {}", value(method))),
            None => {
                let message = format!("the method of {} is not recorded", m.artifact_id);
                c.gap(&s.id, Some(&m.artifact_id), "method", message);
                out.push_str("% To be completed: the method is not recorded.\n");
            }
        }
        if let Some(parameters) = configured(&m, "parameters") {
            facts.push(format!("Parameters: {}", value(parameters)));
        }
        let inputs: Vec<String> = m.dependencies.iter().map(|d| escape(d)).collect();
        if !inputs.is_empty() {
            facts.push(format!("Computed from: {}", inputs.join(", ")));
        }
        out.push_str(&items(&facts));
        if is_values(&m) {
            out.push_str(&value_table(&values(c, &m, false)));
        }
    }
    out
}

fn uncertainty(c: &mut Context<'_>, s: &Section) -> String {
    let mut out = String::new();
    for m in c.chosen(s, is_values) {
        let rows = values(c, &m, true);
        if !rows.is_empty() {
            out.push_str(&format!("\\subsection*{{{}}}\n", name(&m)));
            out.push_str(&value_table(&rows));
        }
    }
    let mut stated = Vec::new();
    let ids: Vec<String> = c
        .artifacts
        .values()
        .filter(|m| is_dataset(m))
        .map(|m| m.artifact_id.clone())
        .collect();
    for id in ids {
        let metadata = c.metadata(&id);
        for (column, info) in metadata["columns"].as_object().into_iter().flatten() {
            if !info["uncertainty"].is_null() {
                stated.push(format!(
                    "Standard uncertainty of {} in {}: {}",
                    escape(column),
                    escape(&id),
                    value(&info["uncertainty"])
                ));
            }
        }
    }
    out.push_str(&items(&stated));
    if out.is_empty() {
        let message = "no uncertainty is recorded".to_string();
        c.gap(&s.id, None, "uncertainty", message);
        out.push_str("% To be completed: no uncertainty is recorded.\n");
    }
    out
}

fn figures(c: &mut Context<'_>, s: &Section) -> String {
    let mut out = String::new();
    for m in c.chosen(s, |m| m.artifact_type == "figure") {
        let image = [".pdf", ".png", ".jpg", ".jpeg"]
            .iter()
            .any(|e| m.path.to_ascii_lowercase().ends_with(e));
        if !image || !safe(&m.path) {
            let message = format!("{} cannot be included by LaTeX", m.path);
            c.gap(&s.id, Some(&m.artifact_id), "file", message);
            continue;
        }
        if m.name.is_none() {
            let message = format!("figure {} has no caption", m.artifact_id);
            c.gap(&s.id, Some(&m.artifact_id), "caption", message);
        }
        out.push_str(&format!(
            "\\begin{{figure}}[htbp]\n\\centering\n\\includegraphics[width=0.8\\linewidth]{{{}}}\n\\caption{{{}}}\\label{{si:{}}}\n\\end{{figure}}\n",
            m.path,
            name(&m),
            m.artifact_id
        ));
    }
    out
}

fn tables(c: &mut Context<'_>, s: &Section) -> String {
    let mut out = String::new();
    for m in c.chosen(s, |m| {
        m.artifact_type == "table" && m.path.ends_with(".tex")
    }) {
        let text = read(c.workspace, &m.path).ok().flatten();
        let Some(text) = text.filter(|_| safe(&m.path)) else {
            let message = format!("{} cannot be read", m.path);
            c.gap(&s.id, Some(&m.artifact_id), "file", message);
            continue;
        };
        if uncommented(&text).contains("\\begin{table}") {
            out.push_str(&format!(
                "\\input{{{}}}\n% litcius:si table si:{}\n",
                m.path, m.artifact_id
            ));
            continue;
        }
        if m.name.is_none() {
            let message = format!("table {} has no caption", m.artifact_id);
            c.gap(&s.id, Some(&m.artifact_id), "caption", message);
        }
        out.push_str(&format!(
            "\\begin{{table}}[htbp]\n\\centering\n\\caption{{{}}}\\label{{si:{}}}\n\\input{{{}}}\n\\end{{table}}\n",
            name(&m),
            m.artifact_id,
            m.path
        ));
    }
    out
}

fn reproducibility(c: &mut Context<'_>, s: &Section) -> String {
    let mut software = BTreeSet::new();
    let mut unrecorded = Vec::new();
    let produced = |m: &ws::Manifest| m.generation.as_ref().is_some_and(|g| g.is_produced());
    for m in c.chosen(s, produced) {
        let generator = m.generation.as_ref().and_then(|g| g.generator.as_ref());
        if let Some(g) = generator {
            let version = g.version.as_deref().unwrap_or("version not recorded");
            software.insert(format!("{} {}", escape(&g.name), escape(version)));
        }
        match configured(&m, "libraries").and_then(Value::as_object) {
            Some(libraries) => software.extend(
                libraries
                    .iter()
                    .map(|(k, v)| format!("{} {}", escape(k), value(v))),
            ),
            None => unrecorded.push(m.artifact_id.clone()),
        }
    }
    for id in unrecorded {
        let message = format!("the software versions behind {id} are not recorded");
        c.gap(&s.id, Some(&id), "software", message);
    }
    items(&software.into_iter().collect::<Vec<_>>())
}

pub(crate) fn collect(workspace: &ws::Workspace, plan: &Plan) -> ws::Result<Facts> {
    let catalog = workspace.load()?;
    let status = workspace.status()?;
    let own = [ARTIFACT, REFS_ARTIFACT];
    let artifacts: BTreeMap<String, ws::Manifest> = catalog
        .artifacts
        .iter()
        .filter(|(id, _)| !own.contains(&id.as_str()))
        .map(|(id, m)| (id.clone(), m.value.clone()))
        .collect();
    let mut c = Context {
        workspace,
        artifacts,
        gaps: Vec::new(),
        used: BTreeSet::new(),
    };
    let mut sections = Vec::new();
    for s in &plan.sections {
        let (title, body) = match s.kind.as_str() {
            "experiment" => ("Experimental Configuration", experiment(&mut c, s)),
            "datasets" => ("Dataset Description", datasets(&mut c, s)),
            "processing" => ("Data Processing Methods", processing(&mut c, s)),
            "analysis" => ("Statistical Analysis", analysis(&mut c, s)),
            "figures" => ("Additional Figures", figures(&mut c, s)),
            "tables" => ("Additional Tables", tables(&mut c, s)),
            "uncertainty" => ("Uncertainty Analysis", uncertainty(&mut c, s)),
            "reproducibility" => ("Reproducibility Information", reproducibility(&mut c, s)),
            _ => ("", String::new()),
        };
        let body = if s.kind == "references" {
            match &plan.bibliography {
                Some(b) => format!(
                    "\\bibliographystyle{{{}}}\n\\bibliography{{{}}}\n",
                    b.style.as_deref().unwrap_or("unsrt"),
                    b.file.trim_end_matches(".bib")
                ),
                None => continue,
            }
        } else {
            let title = escape(s.title.as_deref().unwrap_or(title));
            format!("\\section{{{title}}}\\label{{si:{}}}\n{body}", s.id)
        };
        sections.push(Rendered {
            id: s.id.clone(),
            kind: s.kind.clone(),
            body,
        });
    }
    let outdated = c
        .used
        .iter()
        .filter_map(|id| Some((id, status.artifacts.get(id)?)))
        .filter(|(_, s)| {
            !matches!(
                s.state,
                ws::State::Current | ws::State::Unknown | ws::State::Frozen
            )
        })
        .map(|(id, s)| json!({ "artifactId": id, "state": s.state, "reasons": s.reasons }))
        .collect();
    let mut sources = Vec::new();
    for id in &c.used {
        // Only what has a file can be a dependency.
        if let Some(m) = c.artifacts.get(id) {
            if workspace.hash_file(&m.path)?.is_some() {
                sources.push(id.clone());
            }
        }
    }
    Ok(Facts {
        sections,
        gaps: c.gaps,
        sources,
        outdated,
    })
}

fn manuscript_files(workspace: &ws::Workspace, rel: &str, depth: usize, out: &mut Vec<String>) {
    let Ok(dir) = workspace.resolve(rel) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let (Ok(name), Ok(kind)) = (entry.file_name().into_string(), entry.file_type()) else {
            continue;
        };
        let child = format!("{rel}/{name}");
        if kind.is_dir() && depth < 4 && !name.starts_with('.') {
            manuscript_files(workspace, &child, depth + 1, out);
        } else if kind.is_file() && name.ends_with(".tex") && out.len() < 200 {
            out.push(child);
        }
    }
}

/// `\siref` in the manuscript against the labels of the document.
pub(crate) fn references(workspace: &ws::Workspace, document: &str) -> Value {
    let mut files = Vec::new();
    let manuscript = &workspace.config().directories.manuscript;
    if manuscript != "." {
        manuscript_files(workspace, manuscript, 0, &mut files);
    }
    if workspace.resolve("main.tex").is_ok_and(|p| p.is_file()) {
        files.push("main.tex".into());
    }
    let mut used: BTreeMap<String, String> = BTreeMap::new();
    for file in files {
        let Ok(Some(text)) = read(workspace, &file) else {
            continue;
        };
        for command in commands(&uncommented(&text)) {
            if let ("siref", Some(label)) = (command.name, command.argument) {
                used.entry(label.to_string())
                    .or_insert_with(|| file.clone());
            }
        }
    }
    let labels = merge::labels(document);
    let undefined: Vec<Value> = used
        .iter()
        .filter(|(label, _)| !labels.iter().any(|l| &l.0 == *label))
        .map(|(label, file)| json!({ "label": label, "file": file }))
        .collect();
    let unreferenced: Vec<&String> = labels
        .iter()
        .filter(|l| l.2 != "section" && !used.contains_key(&l.0))
        .map(|l| &l.0)
        .collect();
    json!({
        "labels": labels.iter().map(|(l, n, k)| json!({ "label": l, "number": n, "kind": k })).collect::<Vec<_>>(),
        "undefined": undefined, "unreferenced": unreferenced,
    })
}
