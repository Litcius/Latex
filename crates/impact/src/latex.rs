//! Just enough reading of LaTeX to find commands, sections and references.

/// The text with comments blanked, byte for byte.
pub fn uncommented(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let (mut escaped, mut comment) = (false, false);
    for c in text.chars() {
        if c == '\n' || c == '\r' {
            comment = false;
        } else if c == '%' && !escaped {
            comment = true;
        }
        escaped = c == '\\' && !escaped;
        if comment {
            out.extend(std::iter::repeat_n(' ', c.len_utf8()));
        } else {
            out.push(c);
        }
    }
    out
}

/// One `\name[..]{argument}` in uncommented text.
pub struct Command<'a> {
    pub from: usize,
    pub to: usize,
    pub name: &'a str,
    pub argument: Option<&'a str>,
}

/// Every command, with its first braced argument if one follows directly.
pub fn commands(text: &str) -> Vec<Command<'_>> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'\\' {
            i += 1;
            continue;
        }
        let start = i + 1;
        let mut end = start;
        while bytes.get(end).is_some_and(u8::is_ascii_alphabetic) {
            end += 1;
        }
        if end == start {
            i = start + 1;
            continue;
        }
        let mut at = end;
        let skip = |mut at: usize| {
            while bytes.get(at).is_some_and(u8::is_ascii_whitespace) {
                at += 1;
            }
            at
        };
        if bytes.get(skip(at)) == Some(&b'*') {
            at = skip(at) + 1;
        }
        if bytes.get(skip(at)) == Some(&b'[') {
            if let Some(close) = text[skip(at)..].find(']') {
                at = skip(at) + close + 1;
            }
        }
        let mut argument = None;
        let mut to = end;
        if bytes.get(skip(at)) == Some(&b'{') {
            let open = skip(at);
            if let Some(close) = text[open..].find('}') {
                argument = Some(&text[open + 1..open + close]);
                to = open + close + 1;
            }
        }
        out.push(Command {
            from: i,
            to,
            name: &text[start..end],
            argument,
        });
        i = end;
    }
    out
}

/// The end (after the brace) of the braced group opening at or after `from`.
pub(crate) fn group(text: &str, from: usize) -> Option<(usize, usize)> {
    let open = from + text[from..].find('{')?;
    let mut depth = 0usize;
    let mut escaped = false;
    for (i, c) in text[open..].char_indices() {
        match c {
            '{' if !escaped => depth += 1,
            '}' if !escaped => {
                depth -= 1;
                if depth == 0 {
                    return Some((open, open + i + 1));
                }
            }
            _ => {}
        }
        escaped = c == '\\' && !escaped;
    }
    None
}

/// Spans of `\begin{name}` ... `\end{name}` for the environments asked for.
pub(crate) fn environments(masked: &str, names: &[&str]) -> Vec<(usize, usize)> {
    let mut open: Vec<(&str, usize)> = Vec::new();
    let mut out = Vec::new();
    for c in commands(masked) {
        let Some(name) = c.argument.map(|a| a.trim_end_matches('*')) else {
            continue;
        };
        if !names.contains(&name) {
            continue;
        }
        if c.name == "begin" {
            open.push((name, c.from));
        } else if c.name == "end" {
            if let Some(i) = open.iter().rposition(|(n, _)| *n == name) {
                out.push((open[i].1, c.to));
                open.truncate(i);
            }
        }
    }
    out
}

/// White space collapsed, comments removed: how claim texts are compared.
pub(crate) fn normalized(text: &str) -> String {
    uncommented(text)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Where an optional `[...]` or required `{...}` argument starting at `at` ends.
fn argument_end(text: &str, at: usize, open: char, close: char) -> Option<usize> {
    let rest = &text[at..];
    let trimmed = rest.trim_start();
    if !trimmed.starts_with(open) {
        return None;
    }
    let start = at + rest.len() - trimmed.len();
    let mut depth = 0;
    for (i, c) in text[start..].char_indices() {
        if c == open {
            depth += 1;
        } else if c == close {
            depth -= 1;
            if depth == 0 {
                return Some(start + i + 1);
            }
        }
    }
    None
}

/// The body of a float or box environment that `text` consists of entirely.
pub(crate) fn float_body(text: &str) -> Option<(usize, usize)> {
    let masked = uncommented(text);
    let found = commands(&masked);
    let first = found.first().filter(|c| c.from == 0 && c.name == "begin")?;
    let name = first.argument?;
    if !["figure", "figure*", "table", "table*"].contains(&name) {
        return None;
    }
    let last = found
        .last()
        .filter(|c| c.name == "end" && c.to == text.len())?;
    let start = argument_end(&masked, first.to, '[', ']').unwrap_or(first.to);
    (last.argument == Some(name) && start < last.from).then_some((start, last.from))
}

/// `text` (already normalized) without what only says how large or where
/// something is printed, so that moving or resizing it changes no claim.
pub(crate) fn without_layout(text: &str) -> String {
    const SIZES: [&str; 5] = ["width", "height", "totalheight", "scale", "keepaspectratio"];
    let mut out = String::new();
    let mut done = 0;
    for c in commands(text) {
        if c.from < done {
            continue;
        }
        let (keep, skip) = match (c.name, c.argument) {
            ("includegraphics", _) => {
                let after = c.from + "\\includegraphics".len();
                let after = after + usize::from(text[after..].starts_with('*'));
                let Some(end) = argument_end(text, after, '[', ']') else {
                    continue;
                };
                let inner = text[after..end].trim();
                let kept: Vec<&str> = inner[1..inner.len() - 1]
                    .split(',')
                    .map(str::trim)
                    .filter(|o| !SIZES.contains(&o.split('=').next().unwrap_or(o).trim()))
                    .collect();
                let mut head = text[done..after].to_string();
                if !kept.is_empty() {
                    head = format!("{head}[{}]", kept.join(","));
                }
                (head, end)
            }
            ("begin", Some(name)) => {
                let name = name.trim_end_matches('*');
                let boxed = ["subfigure", "minipage"].contains(&name);
                if !boxed && !["figure", "table"].contains(&name) {
                    continue;
                }
                let mut end = c.to;
                while let Some(next) = argument_end(text, end, '[', ']') {
                    end = next;
                }
                if boxed {
                    end = argument_end(text, end, '{', '}').unwrap_or(end);
                }
                (text[done..c.to].to_string(), end)
            }
            _ => continue,
        };
        out.push_str(&keep);
        done = skip;
    }
    out.push_str(&text[done..]);
    out
}

/// The 1-based line of a byte offset.
pub(crate) fn line_of(text: &str, at: usize) -> usize {
    text.as_bytes()[..at]
        .iter()
        .filter(|b| **b == b'\n')
        .count()
        + 1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_is_not_part_of_a_claim() {
        let a = "\\begin{figure}[t] \\includegraphics[width=0.5\\linewidth, trim=1 2 3 4]{a.pdf} \\end{figure}";
        let b =
            "\\begin{figure}[htbp] \\includegraphics[scale=2,trim=1 2 3 4]{a.pdf} \\end{figure}";
        assert_eq!(without_layout(a), without_layout(b));
        assert_ne!(
            without_layout(a),
            without_layout(&a.replace("1 2 3 4", "0 0 0 0"))
        );
        assert_eq!(
            without_layout("\\includegraphics{a} [1]"),
            "\\includegraphics{a} [1]"
        );
        assert_eq!(
            without_layout("\\begin{subfigure}[b]{0.4\\textwidth}x"),
            "\\begin{subfigure}x"
        );
    }
}
