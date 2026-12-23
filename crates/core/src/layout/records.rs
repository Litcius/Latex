//! Reads the side file of the layout pass. The document was running while it
//! was written and can put anything in it, so every field is bounded and
//! checked, and it only ever says where a box is: what may be edited is taken
//! from the project's own source by the caller.
use crate::types::PdfRect;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

pub const MAX_BYTES: u64 = 4 << 20;
const MAX_FLOATS: usize = 2000;
const MAX_GRAPHICS: usize = 4000;
const SP_PER_BP: f64 = 65781.76;
/// TeX's largest length, about 5.75 m.
const MAX_SP: i64 = (1 << 30) - 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Graphic {
    pub file: String,
    pub line: u32,
    /// The argument of `\includegraphics` as TeX saw it.
    pub name: String,
    pub rect: PdfRect,
    /// `\linewidth`, `\columnwidth` and `\textwidth` where it stands, in points.
    pub line_width: f64,
    pub column_width: f64,
    pub text_width: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Float {
    pub id: u32,
    /// `figure` or `figure*`.
    pub env: String,
    /// The file and lines of `\begin` and `\end`.
    pub file: String,
    pub begin_line: u32,
    pub end_line: u32,
    /// The whole float; absent where LaTeX does not float it, as in beamer.
    pub boxes: Vec<PdfRect>,
    pub graphics: Vec<Graphic>,
    pub captions: Vec<PdfRect>,
    /// Set in a landscape page, where the positions cannot be used.
    pub rotated: bool,
    /// The page has columns that a `figure*` spans.
    pub two_columns: bool,
}

struct Mark {
    page: u32,
    x: i64,
    y: i64,
    page_width: i64,
    page_height: i64,
}

fn number(s: &str) -> Option<i64> {
    let v: i64 = s.parse().ok()?;
    (-MAX_SP..=MAX_SP).contains(&v).then_some(v)
}

fn mark(fields: &[&str]) -> Option<Mark> {
    let [page, x, y, page_width, page_height, mag] = fields else {
        return None;
    };
    let m = Mark {
        page: page.parse().ok().filter(|p| (1..=10_000).contains(p))?,
        x: number(x)?,
        y: number(y)?,
        page_width: number(page_width)?,
        page_height: number(page_height)?,
    };
    // \mag scales the page but not the positions.
    (*mag == "1000" && m.page_width > 0 && m.page_height > 0).then_some(m)
}

/// A box with its reference point at the mark, only if it is on the page.
fn rect(m: &Mark, width: i64, height: i64, depth: i64) -> Option<PdfRect> {
    let top = m.page_height - m.y - height;
    let slack = (50.0 * SP_PER_BP) as i64;
    let inside = width > 0
        && height + depth > 0
        && m.x >= -slack
        && m.x + width <= m.page_width + slack
        && top >= -slack
        && top + height + depth <= m.page_height + slack;
    let bp = |v: i64| v as f64 / SP_PER_BP;
    inside.then(|| PdfRect {
        page: m.page,
        x: bp(m.x),
        y: bp(top),
        width: bp(width),
        height: bp(height + depth),
    })
}

/// The floats of `text`, in the order they begin in the source.
pub fn parse(root: &Path, text: &str) -> Vec<Float> {
    let file = |raw: &str| crate::paths::normalize_tool_path(root, raw);
    let line_no = |s: &str| s.parse::<u32>().ok().filter(|l| *l > 0 && *l < 10_000_000);
    let mut floats: BTreeMap<u32, Float> = BTreeMap::new();
    // ids declared twice are forged or confused; nothing is kept for them
    let mut bad = std::collections::BTreeSet::new();
    let mut starts: BTreeMap<u32, (PdfRect, i64, i64)> = BTreeMap::new();
    let mut graphics = 0;
    for line in text.lines().take(100_000) {
        let Some(rest) = line.strip_prefix("litc1|") else {
            continue;
        };
        let (kind, rest) = rest.split_once('|').unwrap_or((rest, ""));
        let (id, rest) = rest.split_once('|').unwrap_or((rest, ""));
        let Ok(id) = id.parse::<u32>() else { continue };
        if kind == "b" {
            let mut f = rest.splitn(3, '|');
            let (Some(env), Some(begin), Some(path)) = (f.next(), f.next(), f.next()) else {
                continue;
            };
            let (Some(begin_line), Some(path)) = (line_no(begin), file(path)) else {
                continue;
            };
            if floats.len() >= MAX_FLOATS || !matches!(env, "figure" | "figure*") {
                continue;
            }
            let float = Float {
                id,
                env: env.into(),
                file: path,
                begin_line,
                ..Float::default()
            };
            if floats.insert(id, float).is_some() {
                bad.insert(id);
            }
            continue;
        }
        let Some(float) = floats.get_mut(&id) else {
            continue;
        };
        if kind == "e" {
            float.end_line = line_no(rest).unwrap_or(0);
            continue;
        }
        let fields: Vec<&str> = rest.splitn(16, '|').collect();
        let Some(m) = fields.get(..6).and_then(mark) else {
            continue;
        };
        let tail = &fields[6..];
        match (kind, tail) {
            ("f", [width, height, depth, flag, column, text]) => {
                float.rotated |= *flag == "rotated";
                // read outside any box, where they are the page's own
                float.two_columns = matches!(
                    (number(column), number(text)),
                    (Some(c), Some(t)) if c > 0 && t > c + c / 2
                );
                let size = (number(width), number(height), number(depth));
                if let (Some(w), Some(h), Some(d)) = size {
                    float
                        .boxes
                        .extend(rect(&m, w, h, d).filter(|_| float.boxes.len() < 64));
                }
            }
            ("g", [width, height, depth, flag, line, column, text, at, path, name]) => {
                float.rotated |= *flag == "rotated";
                let size = (number(width), number(height), number(depth));
                let (Some(w), Some(h), Some(d)) = size else {
                    continue;
                };
                let (Some(at_line), Some(path), Some(rect)) =
                    (line_no(at), file(path), rect(&m, w, h, d))
                else {
                    continue;
                };
                let length = |s: &str| number(s).filter(|v| *v > 0).map(|v| v as f64 / SP_PER_BP);
                let (Some(line_width), Some(column_width), Some(text_width)) =
                    (length(line), length(column), length(text))
                else {
                    continue;
                };
                let line = at_line;
                if graphics < MAX_GRAPHICS && name.len() <= 512 {
                    graphics += 1;
                    float.graphics.push(Graphic {
                        file: path,
                        line,
                        name: name.to_string(),
                        rect,
                        line_width,
                        column_width,
                        text_width,
                    });
                }
            }
            // The main caption: from the first baseline to the last one.
            ("cs" | "ce", ["figure", width, above, below]) => {
                let (Some(w), Some(a), Some(b)) = (number(width), number(above), number(below))
                else {
                    continue;
                };
                let top = m.page_height - m.y - a;
                if kind == "cs" {
                    if let Some(r) = rect(&m, 1, a, b) {
                        starts.insert(id, (r, top, w));
                    }
                } else if let Some((start, first, w)) = starts.remove(&id) {
                    let bottom = m.page_height - m.y + b;
                    if start.page == m.page && bottom > first && w > 0 && float.captions.len() < 64
                    {
                        float.captions.push(PdfRect {
                            height: (bottom - first) as f64 / SP_PER_BP,
                            width: w as f64 / SP_PER_BP,
                            ..start
                        });
                    }
                }
            }
            _ => {}
        }
    }
    // A caption is as wide as its line; centre it on its float.
    for float in floats.values_mut() {
        for caption in &mut float.captions {
            if let Some(b) = float.boxes.iter().find(|b| b.page == caption.page) {
                caption.x = b.x + (b.width - caption.width).max(0.0) / 2.0;
                caption.width = caption.width.min(b.width);
            }
        }
    }
    floats
        .into_values()
        .filter(|f| !bad.contains(&f.id) && f.end_line >= f.begin_line)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = "1|0|0|39158276|55380996|1000";

    #[test]
    fn hostile_records_are_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        std::fs::write(root.join("main.tex"), "x").unwrap();
        let mark = "1|4736286|4736286|39158276|55380996|1000";
        let text = format!(
            "litc1|b|1|figure|3|./main.tex\nlitc1|e|1|5\n\
             litc1|g|1|{mark}|65536|65536|0||65536|65536|65536|4|./main.tex|a\n\
             litc1|g|1|{mark}|999999999999|1|0||65536|65536|65536|4|./main.tex|huge\n\
             litc1|g|1|{mark}|65536|65536|0||65536|65536|65536|4|../../etc/passwd|out\n\
             litc1|g|1|{mark}|65536|65536|0||65536|65536|65536|4|/etc/passwd|abs\n\
             litc1|g|1|{PAGE}|-1|65536|0||65536|65536|65536|4|./main.tex|negative\n\
             litc1|g|9|{mark}|65536|65536|0||65536|65536|65536|4|./main.tex|undeclared\n\
             litc1|b|2|table|3|./main.tex\nlitc1|e|2|5\n\
             litc1|b|3|figure|3|./main.tex\nlitc1|b|3|figure|9|./main.tex\nlitc1|e|3|12\n\
             litc1|b|4|figure|7|./main.tex\n\
             litc1|g|1|{mark}\ngarbage\n"
        );
        let floats = parse(&root, &text);
        assert_eq!(floats.len(), 1, "{floats:?}");
        let names: Vec<&str> = floats[0].graphics.iter().map(|g| g.name.as_str()).collect();
        assert_eq!(names, ["a"]);
    }
}
