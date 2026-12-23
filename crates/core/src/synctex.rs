//! Reader for `.synctex.gz`, so navigation works without the `synctex` program.
use crate::error::{CoreError, Result};
use crate::types::{PdfRect, SourcePos};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;

const SP_PER_BP: f64 = 65781.76;

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    HBox,
    VBox,
    Leaf,
}

struct Node {
    kind: Kind,
    tag: u32,
    line: u32,
    column: i64,
    h: i64,
    v: i64,
    width: i64,
    height: i64,
    depth: i64,
    parent: Option<usize>,
}

struct Page {
    number: u32,
    nodes: Vec<Node>,
}

pub struct SyncTex {
    inputs: HashMap<u32, String>,
    pages: Vec<Page>,
    scale: f64,
    x_offset: f64,
    y_offset: f64,
}

fn parse_node(kind: Kind, body: &str, parent: Option<usize>, last_v: &mut i64) -> Option<Node> {
    let mut sections = body.split(':');
    let mut ids = sections.next()?.split(',');
    let tag = ids.next()?.parse().ok()?;
    let line = ids.next()?.parse().ok()?;
    let column = ids.next().and_then(|c| c.parse().ok()).unwrap_or(-1);
    let (h, v) = sections.next()?.split_once(',')?;
    let v = if v == "=" { *last_v } else { v.parse().ok()? };
    *last_v = v;
    let mut size = sections
        .next()
        .unwrap_or("")
        .split(',')
        .map(|s| s.parse().unwrap_or(0));
    Some(Node {
        kind,
        tag,
        line,
        column,
        h: h.parse().ok()?,
        v,
        width: size.next().unwrap_or(0),
        height: size.next().unwrap_or(0),
        depth: size.next().unwrap_or(0),
        parent,
    })
}

impl SyncTex {
    pub fn load(path: &Path) -> Result<Self> {
        let file = std::fs::File::open(path)
            .map_err(|_| CoreError::not_found("no SyncTeX data; build the document first"))?;
        let mut bytes = Vec::new();
        flate2::read::GzDecoder::new(file)
            .take(256 << 20)
            .read_to_end(&mut bytes)
            .map_err(|e| CoreError::invalid_input(format!("unreadable SyncTeX data: {e}")))?;
        Ok(Self::parse(&String::from_utf8_lossy(&bytes)))
    }

    pub fn parse(text: &str) -> Self {
        let mut inputs = HashMap::new();
        let mut pages: Vec<Page> = Vec::new();
        let (mut unit, mut mag, mut x_offset, mut y_offset) = (1.0, 1000.0, 0.0, 0.0);
        let mut stack: Vec<usize> = Vec::new();
        let mut in_page = false;
        let mut last_v = 0;
        for line in text.lines() {
            if let Some(rest) = line.strip_prefix("Input:") {
                if let Some((tag, path)) = rest.split_once(':') {
                    if let Ok(tag) = tag.parse() {
                        inputs.insert(tag, path.to_string());
                    }
                }
                continue;
            }
            let number = |s: &str, d: f64| s.trim().parse().unwrap_or(d);
            if let Some(v) = line.strip_prefix("Unit:") {
                unit = number(v, unit);
            } else if let Some(v) = line.strip_prefix("Magnification:") {
                mag = number(v, mag);
            } else if let Some(v) = line.strip_prefix("X Offset:") {
                x_offset = number(v, x_offset);
            } else if let Some(v) = line.strip_prefix("Y Offset:") {
                y_offset = number(v, y_offset);
            }
            let Some(first) = line.chars().next() else {
                continue;
            };
            if first == '{' {
                if let Ok(number) = line[1..].parse() {
                    pages.push(Page {
                        number,
                        nodes: Vec::new(),
                    });
                    in_page = true;
                    stack.clear();
                }
                continue;
            }
            if first == '}' {
                in_page = false;
                continue;
            }
            if !in_page {
                continue;
            }
            let Some(page) = pages.last_mut() else {
                continue;
            };
            let kind = match first {
                '(' | 'h' => Kind::HBox,
                '[' | 'v' => Kind::VBox,
                'x' | 'k' | 'g' | '$' | 'r' => Kind::Leaf,
                ')' | ']' => {
                    stack.pop();
                    continue;
                }
                _ => continue,
            };
            let node = parse_node(kind, &line[1..], stack.last().copied(), &mut last_v);
            let opens = first == '(' || first == '[';
            if let Some(node) = node {
                page.nodes.push(node);
                if opens {
                    stack.push(page.nodes.len() - 1);
                }
            }
        }
        SyncTex {
            inputs,
            pages,
            scale: unit * mag / 1000.0,
            x_offset,
            y_offset,
        }
    }

    /// Project-relative names of the input files, by tag.
    fn project_inputs(&self, root: &Path) -> HashMap<u32, String> {
        self.inputs
            .iter()
            .filter_map(|(tag, raw)| Some((*tag, crate::paths::normalize_tool_path(root, raw)?)))
            .collect()
    }

    fn rect(&self, page: u32, n: &Node) -> PdfRect {
        let bp = |sp: i64, offset: f64| (sp as f64 * self.scale + offset) / SP_PER_BP;
        PdfRect {
            page,
            x: bp(n.h, self.x_offset),
            y: bp(n.v - n.height, self.y_offset),
            width: bp(n.width, 0.0),
            height: bp(n.height + n.depth, 0.0),
        }
    }

    /// Whether the pages of two builds are laid out alike: the same vertical
    /// boxes, glue, kerns and other nodes at the same places. Horizontal boxes
    /// are left out (the layout pass adds some of its own); 2 sp is allowed for
    /// LaTeX's own 1 sp depth on full-width floats.
    pub(crate) fn same_geometry(&self, other: &SyncTex) -> bool {
        fn nodes(p: &Page) -> impl Iterator<Item = &Node> {
            p.nodes.iter().filter(|n| n.kind != Kind::HBox)
        }
        let near = |a: i64, b: i64| a.abs_diff(b) <= 2;
        self.pages.len() == other.pages.len()
            && self.pages.iter().zip(&other.pages).all(|(a, b)| {
                nodes(a).count() == nodes(b).count()
                    && nodes(a).zip(nodes(b)).all(|(x, y)| {
                        x.kind == y.kind
                            && near(x.h, y.h)
                            && near(x.v, y.v)
                            && near(x.width, y.width)
                            && near(x.height, y.height)
                            && near(x.depth, y.depth)
                    })
            })
    }

    pub fn forward(&self, root: &Path, path: &str, line: u32) -> Vec<PdfRect> {
        let tags: HashSet<u32> = self
            .project_inputs(root)
            .into_iter()
            .filter(|(_, p)| p == path)
            .map(|(t, _)| t)
            .collect();
        let all = || {
            self.pages.iter().flat_map(|p| {
                p.nodes
                    .iter()
                    .filter(|n| tags.contains(&n.tag) && n.kind != Kind::VBox)
            })
        };
        // The requested line, else the next one with output, else the previous.
        let Some(target) = all()
            .map(|n| n.line)
            .filter(|l| *l >= line)
            .min()
            .or_else(|| all().map(|n| n.line).max())
        else {
            return Vec::new();
        };
        let has_leaf = all().any(|n| n.line == target && n.kind == Kind::Leaf);
        let mut rects = Vec::new();
        for page in &self.pages {
            let mut boxes = Vec::new();
            for (index, n) in page.nodes.iter().enumerate() {
                if !tags.contains(&n.tag) || n.line != target || n.kind == Kind::VBox {
                    continue;
                }
                if has_leaf && n.kind != Kind::Leaf {
                    continue;
                }
                let mut at = Some(index);
                while let Some(i) = at.filter(|&i| page.nodes[i].kind != Kind::HBox) {
                    at = page.nodes[i].parent;
                }
                if let Some(i) = at.filter(|i| !boxes.contains(i)) {
                    boxes.push(i);
                }
            }
            rects.extend(
                boxes
                    .into_iter()
                    .map(|i| self.rect(page.number, &page.nodes[i])),
            );
        }
        rects.truncate(64);
        rects
    }

    /// The typeset lines that hold only output of the source lines `from..=to`.
    /// Unlike `forward`, nothing nearby stands in when there is none.
    pub fn lines(&self, root: &Path, path: &str, from: u32, to: u32) -> Vec<PdfRect> {
        let tags: HashSet<u32> = self
            .project_inputs(root)
            .into_iter()
            .filter(|(_, p)| p == path)
            .map(|(t, _)| t)
            .collect();
        let mut rects = Vec::new();
        for page in &self.pages {
            // boxes around whole columns and pages are not lines of text
            let mut around = HashSet::new();
            for n in page.nodes.iter().filter(|n| n.kind == Kind::VBox) {
                let mut at = n.parent;
                while let Some(i) = at {
                    around.insert(i);
                    at = page.nodes[i].parent;
                }
            }
            // per horizontal box: holds such output, and holds other output
            let mut boxes: std::collections::BTreeMap<usize, (bool, bool)> = Default::default();
            for n in page.nodes.iter().filter(|n| n.kind == Kind::Leaf) {
                let mut at = n.parent;
                while let Some(i) = at.filter(|&i| page.nodes[i].kind != Kind::HBox) {
                    at = page.nodes[i].parent;
                }
                if let Some(i) = at.filter(|i| !around.contains(i)) {
                    let seen = boxes.entry(i).or_default();
                    if tags.contains(&n.tag) && (from..=to).contains(&n.line) {
                        seen.0 = true;
                    } else {
                        seen.1 = true;
                    }
                }
            }
            // the text of a page is in the tallest box of its third level; headers
            // and footers are not, and are tagged with whatever was being read
            let level = |mut i: usize| {
                let mut vboxes = Vec::new();
                while let Some(p) = page.nodes[i].parent {
                    if page.nodes[p].kind == Kind::VBox {
                        vboxes.push(p);
                    }
                    i = p;
                }
                vboxes
            };
            let third = |i: usize| level(i).into_iter().rev().nth(2);
            let body = (0..page.nodes.len())
                .filter(|&i| page.nodes[i].kind == Kind::VBox && level(i).len() == 2)
                .max_by_key(|&i| page.nodes[i].height + page.nodes[i].depth);
            boxes.retain(|&i, _| body.is_some() && third(i) == body);
            rects.extend(
                boxes
                    .into_iter()
                    .filter(|(_, seen)| *seen == (true, false))
                    .map(|(i, _)| self.rect(page.number, &page.nodes[i])),
            );
        }
        rects.truncate(256);
        rects
    }

    pub fn inverse(&self, root: &Path, page: u32, x: f64, y: f64) -> Option<SourcePos> {
        let inputs = self.project_inputs(root);
        let page = self.pages.iter().find(|p| p.number == page)?;
        let to_sp = |v: f64, offset: f64| ((v * SP_PER_BP - offset) / self.scale) as i64;
        let (x, y) = (to_sp(x, self.x_offset), to_sp(y, self.y_offset));
        let gap = |lo: i64, hi: i64, v: i64| (lo - v).max(v - hi).max(0) as i128;
        // Closest horizontal box (containing ones first, then the smallest).
        let mut boxes: Vec<(i128, i128, usize)> = page
            .nodes
            .iter()
            .enumerate()
            .filter(|(_, n)| n.kind == Kind::HBox && n.width > 0)
            .map(|(i, n)| {
                let dx = gap(n.h, n.h + n.width, x);
                let dy = gap(n.v - n.height, n.v + n.depth, y);
                (
                    dx * dx + dy * dy,
                    n.width as i128 * (n.height + n.depth).max(1) as i128,
                    i,
                )
            })
            .collect();
        boxes.sort_unstable();
        for (_, _, index) in boxes {
            let within = |mut i: usize| loop {
                match page.nodes[i].parent {
                    Some(p) if p == index => return true,
                    Some(p) => i = p,
                    None => return false,
                }
            };
            let best = page
                .nodes
                .iter()
                .enumerate()
                .skip(index + 1)
                .filter(|(i, n)| n.kind != Kind::VBox && inputs.contains_key(&n.tag) && within(*i))
                .min_by_key(|(_, n)| (n.h.abs_diff(x), n.kind != Kind::Leaf))
                .map(|(_, n)| n)
                .or_else(|| Some(&page.nodes[index]).filter(|n| inputs.contains_key(&n.tag)));
            if let Some(n) = best {
                return Some(SourcePos {
                    path: inputs[&n.tag].clone(),
                    line: n.line,
                    column: n.column.max(1) as u32,
                });
            }
        }
        None
    }
}
