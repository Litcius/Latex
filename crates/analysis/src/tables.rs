//! LaTeX tables made from datasets and analysis results. The files need
//! `booktabs` (and `siunitx` if asked for); the `plain` style needs no package.

use std::fmt::Write;

use litcius_workspace as ws;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::error::{invalid, Result};
use crate::worker::Session;

const MAX_ROWS: u64 = 500;
const MAX_COLUMNS: usize = 20;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Layout {
    /// `booktabs` (default) or `plain`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    style: Option<String>,
    #[serde(default)]
    siunitx: bool,
    /// Significant digits. Without it dataset cells keep their text and
    /// computed numbers get four.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    digits: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    caption: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    label: Option<String>,
}

enum Cell {
    Empty,
    Text(String),
    /// A decimal string.
    Number(String),
}

struct Table {
    header: Vec<String>,
    /// Which columns hold numbers.
    numeric: Vec<bool>,
    rows: Vec<Vec<Cell>>,
}

/// `x` with `digits` significant digits, as a decimal string.
pub(crate) fn significant(x: f64, digits: usize) -> String {
    if x == 0.0 {
        return "0".into();
    }
    let scientific = format!("{:.*e}", digits - 1, x);
    let exponent: i32 = scientific
        .split_once('e')
        .and_then(|(_, e)| e.parse().ok())
        .unwrap_or(0);
    if (-4..digits as i32).contains(&exponent) {
        format!("{:.*}", (digits as i32 - 1 - exponent) as usize, x)
    } else {
        scientific
    }
}

/// The shortest decimal string that reads back as `x`.
pub(crate) fn shortest(x: f64) -> String {
    match x == 0.0 || (1e-4..1e15).contains(&x.abs()) {
        true => format!("{x}"),
        false => format!("{x:e}"),
    }
}

/// A number of a worker result, which writes non-finite ones as `{"$float"}`.
fn number(value: &Value, digits: usize) -> Cell {
    match value.as_f64() {
        Some(x) if value.is_u64() || value.is_i64() => Cell::Number(format!("{x}")),
        Some(x) => Cell::Number(significant(x, digits)),
        None => value["$float"]
            .as_str()
            .map_or(Cell::Empty, |t| Cell::Text(t.into())),
    }
}

fn text(t: impl Into<String>) -> Cell {
    Cell::Text(t.into())
}

/// The table as LaTeX, and what to record about it.
pub(crate) fn render(
    session: &mut Session<'_>,
    dataset: &str,
    info: &Value,
    content: &Map<String, Value>,
    layout: &Layout,
) -> Result<(String, Map<String, Value>)> {
    let digits = usize::from(layout.digits.unwrap_or(4));
    if !(1..=17).contains(&digits) {
        return Err(invalid("digits is 1 to 17"));
    }
    let mut params = content.clone();
    let kind = params.remove("kind");
    let kind = kind.as_ref().and_then(Value::as_str).unwrap_or_default();
    let columns = info["columns"].as_array().cloned().unwrap_or_default();
    let unit = |name: &str| {
        let found = columns.iter().find(|c| c["name"] == name);
        found.and_then(|c| c["unit"].as_str()).map(str::to_string)
    };
    let heading = |name: &str| match unit(name) {
        Some(unit) => format!("{} ({})", ws::escape_latex(name), ws::escape_unit(&unit)),
        None => ws::escape_latex(name),
    };

    let mut libraries = Value::Null;
    let mut call = |session: &mut Session<'_>, method: &str, mut params: Map<String, Value>| {
        params.insert("datasetId".into(), dataset.into());
        let mut result = session.call(method, params.into())?;
        if let Some(residuals) = result["residualsDatasetId"].as_str() {
            session.call("dataset.close", json!({ "datasetId": residuals }))?;
        }
        libraries = result["record"]["libraries"].take();
        Ok::<_, crate::Error>(result)
    };
    let table = match kind {
        "rows" => {
            let offset = params.get("offset").and_then(Value::as_u64).unwrap_or(0);
            let limit = params.get("limit").and_then(Value::as_u64);
            let total = info["rows"].as_u64().unwrap_or(0).saturating_sub(offset);
            let count = limit.map_or(total, |l| l.min(total));
            if count > MAX_ROWS {
                return Err(invalid(format!(
                    "a table holds at most {MAX_ROWS} rows; give a limit"
                )));
            }
            let mut page = json!({ "datasetId": dataset, "offset": offset, "limit": count.max(1) });
            if let Some(columns) = params.get("columns") {
                page["columns"] = columns.clone();
            }
            let page = session.call("dataset.page", page)?;
            let names: Vec<String> = serde_json::from_value(page["columns"].clone())
                .map_err(|e| invalid(e.to_string()))?;
            let numeric: Vec<bool> = names
                .iter()
                .map(|n| {
                    columns.iter().any(|c| {
                        c["name"] == n.as_str() && (c["type"] == "number" || c["type"] == "integer")
                    })
                })
                .collect();
            let round = |t: &str| match (layout.digits, t.parse::<f64>()) {
                (Some(_), Ok(x)) if x.is_finite() && t.contains(['.', 'e', 'E']) => {
                    significant(x, digits)
                }
                _ => t.into(),
            };
            let rows = page["rows"].as_array().cloned().unwrap_or_default();
            let rows = rows
                .iter()
                .take(count as usize)
                .map(|r| {
                    let cells = r["cells"].as_array().cloned().unwrap_or_default();
                    cells
                        .iter()
                        .zip(&numeric)
                        .map(|(c, numeric)| match c.as_str() {
                            None => Cell::Empty,
                            Some(t) if *numeric => Cell::Number(round(t)),
                            Some(t) => text(t),
                        })
                        .collect()
                })
                .collect();
            Table {
                header: names.iter().map(|n| heading(n)).collect(),
                numeric,
                rows,
            }
        }
        "describe" => {
            let result = call(session, "analysis.describe", params)?;
            let found = result["columns"].as_array().cloned().unwrap_or_default();
            let statistics = [
                ("n", "$n$"),
                ("missing", "Missing"),
                ("mean", "Mean"),
                ("std", "Standard deviation"),
                ("standardError", "Standard error"),
                ("min", "Minimum"),
                ("median", "Median"),
                ("max", "Maximum"),
            ];
            let mut header = vec!["Statistic".to_string()];
            header.extend(
                found
                    .iter()
                    .map(|c| heading(c["column"].as_str().unwrap_or_default())),
            );
            let rows = statistics
                .iter()
                .map(|(key, title)| {
                    let title = Cell::Text(format!("\u{0}{title}"));
                    std::iter::once(title)
                        .chain(found.iter().map(|c| number(&c[*key], digits)))
                        .collect()
                })
                .collect();
            let mut numeric = vec![true; header.len()];
            numeric[0] = false;
            Table {
                header,
                numeric,
                rows,
            }
        }
        "correlation" => {
            let result = call(session, "analysis.correlation", params)?;
            let names: Vec<String> = serde_json::from_value(result["columns"].clone())
                .map_err(|e| invalid(e.to_string()))?;
            let rows = names
                .iter()
                .zip(result["matrix"].as_array().into_iter().flatten())
                .map(|(name, row)| {
                    std::iter::once(text(name.as_str()))
                        .chain(
                            row.as_array()
                                .into_iter()
                                .flatten()
                                .map(|v| number(v, digits)),
                        )
                        .collect()
                })
                .collect();
            let mut header = vec![String::new()];
            header.extend(names.iter().map(|n| ws::escape_latex(n)));
            let mut numeric = vec![true; header.len()];
            numeric[0] = false;
            Table {
                header,
                numeric,
                rows,
            }
        }
        "regression" | "fit" => {
            let method = match kind {
                "fit" => "analysis.fit",
                _ => "analysis.regression",
            };
            params.remove("values");
            params.remove("valuesPath");
            let result = call(session, method, params)?;
            let rows = result["coefficients"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|c| {
                    let term = c["term"]
                        .as_str()
                        .or(c["name"].as_str())
                        .unwrap_or_default();
                    std::iter::once(text(term))
                        .chain(
                            ["estimate", "standardError", "lower", "upper"]
                                .iter()
                                .map(|k| number(&c[*k], digits)),
                        )
                        .collect()
                })
                .collect();
            let level = result["confidence"]["level"].as_f64().unwrap_or(0.95) * 100.0;
            Table {
                header: vec![
                    "Term".into(),
                    "Estimate".into(),
                    "Standard error".into(),
                    format!("Lower {level}\\%"),
                    format!("Upper {level}\\%"),
                ],
                numeric: vec![false, true, true, true, true],
                rows,
            }
        }
        "test" => {
            let result = call(session, "analysis.test", params)?;
            let name = result["statisticName"].as_str().unwrap_or("Statistic");
            let mut rows = vec![vec![text(name), number(&result["statistic"], digits)]];
            if result["degreesOfFreedom"].is_number() {
                let df = number(&result["degreesOfFreedom"], digits);
                rows.push(vec![text("Degrees of freedom"), df]);
            }
            rows.push(vec![text("p-value"), number(&result["pValue"], digits)]);
            if result["n"].is_number() {
                rows.push(vec![text("n"), number(&result["n"], digits)]);
            }
            for effect in result["effectSizes"].as_array().into_iter().flatten() {
                let name = effect["name"].as_str().unwrap_or_default();
                rows.push(vec![text(name), number(&effect["value"], digits)]);
            }
            Table {
                header: vec!["Quantity".into(), "Value".into()],
                numeric: vec![false, true],
                rows,
            }
        }
        _ => {
            return Err(invalid(
                "content.kind is rows, describe, correlation, regression, fit or test",
            ))
        }
    };
    let rows = table.rows.len();
    let latex = write(&table, layout)?;
    let mut record = Map::new();
    record.insert("libraries".into(), libraries);
    record.insert("rows".into(), rows.into());
    Ok((latex, record))
}

fn cell(cell: &Cell, siunitx: bool) -> String {
    let out = match cell {
        Cell::Empty => return String::new(),
        // Fixed headings of this module, already LaTeX.
        Cell::Text(t) => match t.strip_prefix('\u{0}') {
            Some(latex) => return latex.into(),
            None => ws::escape_latex(t),
        },
        Cell::Number(n) => match ws::latex_number(n) {
            Some(_) if siunitx => return format!("\\num{{{n}}}"),
            Some(latex) => return latex,
            None => ws::escape_latex(n),
        },
    };
    // After `\\` these would be read as its arguments.
    match out.starts_with(['[', '*']) {
        true => format!("{{}}{out}"),
        false => out,
    }
}

fn write(table: &Table, layout: &Layout) -> Result<String> {
    let booktabs = match layout.style.as_deref() {
        None | Some("booktabs") => true,
        Some("plain") => false,
        Some(_) => return Err(invalid("style is \"booktabs\" or \"plain\"")),
    };
    if table.header.is_empty() || table.header.len() > MAX_COLUMNS {
        return Err(invalid(format!("a table has 1 to {MAX_COLUMNS} columns")));
    }
    let label = layout.label.as_deref();
    let plain_label = |c: char| c.is_ascii_alphanumeric() || ":-_.".contains(c);
    if label.is_some_and(|l| !l.chars().all(plain_label)) {
        return Err(invalid(
            "a label has letters, digits, ':', '-', '_' and '.'",
        ));
    }
    let (top, mid, bottom) = match booktabs {
        true => ("\\toprule", "\\midrule", "\\bottomrule"),
        false => ("\\hline", "\\hline", "\\hline"),
    };
    let mut packages = Vec::new();
    if booktabs {
        packages.push("\\usepackage{booktabs}");
    }
    if layout.siunitx {
        packages.push("\\usepackage{siunitx}");
    }
    let mut out = String::from("% Generated by Litcius Data Analysis. Edits will be lost.\n");
    if !packages.is_empty() {
        let _ = writeln!(out, "% Needs: {}", packages.join(" "));
    }
    let float = layout.caption.is_some() || label.is_some();
    if float {
        out.push_str("\\begin{table}\n\\centering\n");
        if let Some(caption) = &layout.caption {
            let _ = writeln!(out, "\\caption{{{}}}", ws::escape_latex(caption));
        }
        if let Some(label) = label {
            let _ = writeln!(out, "\\label{{{label}}}");
        }
    }
    let spec: String = table
        .numeric
        .iter()
        .map(|n| if *n { 'r' } else { 'l' })
        .collect();
    let _ = writeln!(out, "\\begin{{tabular}}{{{spec}}}\n{top}");
    let line = |cells: Vec<String>| format!("{} \\\\\n", cells.join(" & "));
    let header =
        table
            .header
            .iter()
            .enumerate()
            .map(|(i, h)| match i == 0 && h.starts_with(['[', '*']) {
                true => format!("{{}}{h}"),
                false => h.clone(),
            });
    out.push_str(&line(header.collect()));
    let _ = writeln!(out, "{mid}");
    for row in &table.rows {
        out.push_str(&line(row.iter().map(|c| cell(c, layout.siunitx)).collect()));
    }
    let _ = writeln!(out, "{bottom}\n\\end{{tabular}}");
    if float {
        out.push_str("\\end{table}\n");
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_and_cells() {
        assert_eq!(significant(0.104, 4), "0.1040");
        assert_eq!(significant(-4.0, 4), "-4.000");
        assert_eq!(significant(1234.0, 4), "1234");
        assert_eq!(significant(12345.0, 4), "1.234e4");
        assert_eq!(significant(9.9999e-7, 3), "1.00e-6");
        assert_eq!(shortest(1e-30), "1e-30");
        for n in [significant(-1.5e-9, 2), shortest(f64::MAX)] {
            assert!(ws::latex_number(&n).is_some(), "{n}");
        }
        assert_eq!(cell(&text("[a]_1"), false), "{}[a]\\_1");
        assert_eq!(cell(&Cell::Number("-1".into()), true), "\\num{-1}");
        assert_eq!(
            cell(&Cell::Number("\\input".into()), true),
            "\\textbackslash{}input"
        );
    }
}
