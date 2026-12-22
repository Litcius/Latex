//! Parsers for TeX, BibTeX and Biber logs.
use crate::types::{Diagnostic, Severity, Source};
use regex::Regex;
use std::path::Path;
use std::sync::LazyLock;

macro_rules! re {
    ($name:ident, $pattern:literal) => {
        static $name: LazyLock<Regex> =
            LazyLock::new(|| Regex::new($pattern).expect("valid built-in pattern"));
    };
}

re!(
    FILE_LINE,
    r"^((?:[A-Za-z]:)?[^:]*?\.[A-Za-z0-9]{1,8}):(\d+): (.*)$"
);
re!(L_LINE, r"^l\.(\d+) ?(.*)$");
re!(
    WARNING,
    r"^(LaTeX|LaTeX Font|LaTeX3|pdfTeX|(?:Package|Class|Module) (\S+)) [Ww]arning: (.*)$"
);
re!(PKG_ERROR, r"^(?:Package|Class|Module) (\S+) Error: ");
re!(INPUT_LINE, r"on (?:input )?line (\d+)");
re!(BOX_LINES, r"at lines? (\d+)");
re!(BIB_AT, r"^(.*)---line (\d+) of file (.+)$");
re!(BIB_IN, r"line (\d+) of file (.+)$");
re!(BIBER, r"> (WARN|ERROR) - (.*)$");
re!(BIBER_LINE, r", line (\d+),");

/// Rejoins lines that TeX wrapped at its default 79 columns.
fn unwrap_lines(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut joining = false;
    for raw in text.lines() {
        let full = raw.len() == 79 || raw.chars().count() == 79;
        // An error message always starts its own line, even after a 79-column one.
        let starts_message = raw.starts_with("! ") || raw.starts_with("./");
        match out.last_mut() {
            Some(last) if joining && !starts_message => last.push_str(raw),
            _ => out.push(raw.to_string()),
        }
        joining = full && !raw.ends_with("...");
    }
    out
}

fn hint(message: &str) -> Option<String> {
    let m = message;
    let text = if m.contains("Undefined control sequence") {
        "A command is misspelled or its package is not loaded. Check the name shown in the context."
    } else if m.contains("Missing $ inserted") {
        "A math-only symbol such as _ or ^ is used in text. Wrap it in $...$ or escape it (\\_)."
    } else if m.contains("File `") && m.contains(".sty' not found") {
        "A package is not installed. Install it with your TeX distribution's package manager or remove \\usepackage."
    } else if m.contains("File `") && m.contains(".cls' not found") {
        "The document class is not available. Add the .cls file to the project or install it."
    } else if m.contains("not found") && (m.contains("File `") || m.contains("I can't find file")) {
        "Check the file name, its path relative to the project root, and letter case."
    } else if m.contains("Runaway argument")
        || m.contains("File ended while scanning")
        || m.contains("Paragraph ended before")
    {
        "An argument is not closed. Look for a missing } near the reported line."
    } else if m.contains("Environment") && m.contains("undefined") {
        "Unknown environment. Check the spelling or load the package that defines it."
    } else if m.contains("ended by \\end") || m.contains("occurred inside a group") {
        "A \\begin and \\end (or { and }) do not match. Close the innermost open one first."
    } else if m.contains("Missing } inserted") || m.contains("Missing { inserted") {
        "Braces are unbalanced near this line."
    } else if m.contains("Extra alignment tab") {
        "A table row has more & separators than the column specification allows."
    } else if m.contains("Double subscript") || m.contains("Double superscript") {
        "Group nested scripts with braces, for example x_{i_j}."
    } else if m.contains("Missing \\begin{document}") {
        "Text or a command that produces output appears before \\begin{document}."
    } else if m.starts_with("Reference `") || m.contains("undefined references") {
        "No \\label with this name exists. Check the spelling."
    } else if m.starts_with("Citation") || m.contains("database entry") {
        "The citation key is not in the bibliography database."
    } else if m.contains("Unicode character") {
        "This character is not supported by the engine. Use XeLaTeX or LuaLaTeX, or a LaTeX command."
    } else {
        return None;
    };
    Some(text.to_string())
}

struct Parser<'a> {
    root: &'a Path,
    main: Option<&'a str>,
    stack: Vec<Option<String>>,
    out: Vec<Diagnostic>,
}

impl Parser<'_> {
    fn current(&self) -> Option<String> {
        match self.stack.iter().rev().flatten().next() {
            Some(raw) => crate::paths::normalize_tool_path(self.root, raw),
            None => self.main.map(str::to_string),
        }
    }

    fn push(
        &mut self,
        severity: Severity,
        source: Source,
        message: &str,
        file: Option<String>,
        line: Option<u32>,
        context: Option<String>,
    ) {
        let message = message.trim().to_string();
        let exists = self.out.iter().any(|d| {
            d.severity == severity && d.message == message && d.file == file && d.line == line
        });
        if !exists && self.out.len() < 1000 {
            let hint = hint(&message).or_else(|| context.as_deref().and_then(hint));
            self.out.push(Diagnostic {
                severity,
                message,
                file,
                line,
                source,
                hint,
                context,
            });
        }
    }

    /// Tracks `(file ... )` nesting.
    fn scan(&mut self, line: &str) {
        for (i, c) in line.char_indices() {
            if c == ')' {
                self.stack.pop();
            } else if c == '(' {
                let rest = &line[i + 1..];
                let token = match rest.strip_prefix('"') {
                    Some(q) => q.split('"').next().unwrap_or(""),
                    None => rest
                        .split([' ', '(', ')', '[', '{', '<'])
                        .next()
                        .unwrap_or(""),
                };
                let extension = token.rsplit_once('.').is_some_and(|(stem, ext)| {
                    !stem.is_empty()
                        && (1..=8).contains(&ext.len())
                        && ext.chars().all(|c| c.is_ascii_alphanumeric())
                        && ext.chars().any(|c| c.is_ascii_alphabetic())
                });
                let file = extension
                    && (token.contains('/') || token.contains('\\') || !token.ends_with("pt"));
                self.stack.push(file.then(|| token.to_string()));
            }
        }
    }
}

/// Parses one engine log. `main` is the project-relative root document.
pub fn parse_tex(log: &str, root: &Path, main: Option<&str>) -> Vec<Diagnostic> {
    let lines = unwrap_lines(log);
    let mut p = Parser {
        root,
        main,
        stack: Vec::new(),
        out: Vec::new(),
    };
    let mut runaway: Option<String> = None;
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i].as_str();
        i += 1;

        if line.starts_with("Runaway ") {
            let arg = lines.get(i).map(String::as_str).unwrap_or("");
            runaway = Some(format!("{line} {arg}"));
            i += usize::from(!arg.starts_with('!') && !FILE_LINE.is_match(arg));
            continue;
        }

        let file_line = FILE_LINE.captures(line).filter(|c| !c[1].starts_with('('));
        if file_line.is_some() || line.starts_with("! ") {
            let (file, mut number, mut message) = match &file_line {
                Some(c) => (
                    crate::paths::normalize_tool_path(root, &c[1]),
                    c[2].parse().ok(),
                    c[3].to_string(),
                ),
                None => (p.current(), None, line[2..].to_string()),
            };
            if let Some(c) = PKG_ERROR.captures(&message) {
                let prefix = format!("({})", &c[1]);
                while let Some(more) = lines.get(i).and_then(|l| l.strip_prefix(&prefix)) {
                    message = format!("{message} {}", more.trim());
                    i += 1;
                }
            }
            // The offending source follows as `l.NN text`.
            let mut context = runaway.take();
            // A following "Emergency stop" belongs to this error and carries its line.
            let next_error = |l: &String| {
                !l.contains("Emergency stop")
                    && (l.starts_with("! ") || FILE_LINE.is_match(l) || l.contains("Warning:"))
            };
            let found = lines[i..]
                .iter()
                .take(30)
                .take_while(|l| !next_error(l))
                .enumerate()
                .find_map(|(k, l)| L_LINE.captures(l).map(|c| (k, c)));
            if let Some((k, c)) = found {
                number = number.or_else(|| c[1].parse().ok());
                let rest = lines.get(i + k + 1).map(|l| l.trim()).unwrap_or("");
                let text = format!("{} {rest}", c[2].trim()).trim().to_string();
                context = match context {
                    Some(r) => Some(format!("{r}\nl.{} {text}", &c[1])),
                    None => Some(format!("l.{} {text}", &c[1])),
                };
                i += k + 2;
            }
            let secondary =
                message.starts_with("Emergency stop") || message.starts_with("==> Fatal error");
            if !(secondary && p.out.iter().any(|d| d.severity == Severity::Error)) {
                p.push(
                    Severity::Error,
                    Source::Latex,
                    &message,
                    file,
                    number,
                    context,
                );
            }
            continue;
        }

        if let Some(c) = WARNING.captures(line) {
            let mut message = c[3].to_string();
            if let Some(name) = c.get(2) {
                let prefix = format!("({})", name.as_str());
                while let Some(more) = lines.get(i).and_then(|l| l.strip_prefix(&prefix)) {
                    message = format!("{message} {}", more.trim());
                    i += 1;
                }
                message = format!("{}: {message}", name.as_str());
            } else {
                while !message.ends_with('.') {
                    match lines.get(i).filter(|l| !l.trim().is_empty()) {
                        Some(more) => message = format!("{message} {}", more.trim()),
                        None => break,
                    }
                    i += 1;
                }
            }
            if message.starts_with("There were undefined") {
                continue;
            }
            let number = INPUT_LINE
                .captures(&message)
                .and_then(|c| c[1].parse().ok());
            let severity =
                if message.starts_with("Label(s) may have changed") || &c[1] == "LaTeX Font" {
                    Severity::Info
                } else {
                    Severity::Warning
                };
            let file = p.current();
            p.push(severity, Source::Latex, &message, file, number, None);
            continue;
        }

        if line.starts_with("Overfull \\") || line.starts_with("Underfull \\") {
            let number = BOX_LINES.captures(line).and_then(|c| c[1].parse().ok());
            let file = p.current();
            p.push(Severity::Info, Source::Latex, line, file, number, None);
            // The box contents are arbitrary text, possibly with parentheses.
            if line.contains("box (") && !line.contains("has occurred") {
                while i < lines.len() && !lines[i].trim().is_empty() {
                    i += 1;
                }
            }
            continue;
        }
        if line.starts_with("Missing character:") || line.starts_with("(\\end occurred inside") {
            let file = p.current();
            let message = line.trim_matches(['(', ')']);
            p.push(Severity::Warning, Source::Latex, message, file, None, None);
            continue;
        }
        p.scan(line);
    }
    p.out
}

/// Parses a `.blg` file written by BibTeX or Biber.
pub fn parse_blg(log: &str, root: &Path) -> Vec<Diagnostic> {
    let mut p = Parser {
        root,
        main: None,
        stack: Vec::new(),
        out: Vec::new(),
    };
    let lines: Vec<&str> = log.lines().collect();
    let file_of = |raw: &str| crate::paths::normalize_tool_path(root, raw);
    for (i, line) in lines.iter().enumerate() {
        if let Some(c) = BIBER.captures(line) {
            let severity = if &c[1] == "ERROR" {
                Severity::Error
            } else {
                Severity::Warning
            };
            let number = BIBER_LINE.captures(&c[2]).and_then(|c| c[1].parse().ok());
            p.push(severity, Source::Biber, &c[2], None, number, None);
        } else if let Some(warning) = line.strip_prefix("Warning--") {
            let at = lines
                .get(i + 1)
                .and_then(|l| l.strip_prefix("--"))
                .and_then(|l| {
                    BIB_IN
                        .captures(l)
                        .map(|c| (file_of(&c[2]), c[1].parse().ok()))
                });
            let (file, number) = at.unwrap_or((None, None));
            p.push(
                Severity::Warning,
                Source::Bibtex,
                warning,
                file,
                number,
                None,
            );
        } else if let Some(c) = BIB_AT.captures(line) {
            let mut message = c[1].trim().to_string();
            if message.is_empty() && i > 0 {
                message = lines[i - 1].trim().to_string();
            }
            let context = lines.get(i + 1).map(|l| l.trim().to_string());
            let (file, number) = (file_of(&c[3]), c[2].parse().ok());
            p.push(
                Severity::Error,
                Source::Bibtex,
                &message,
                file,
                number,
                context,
            );
        } else if line.starts_with("I couldn't open") || line.starts_with("I found no \\") {
            let previous_has_location = lines.get(i + 1).is_some_and(|l| l.starts_with("---"));
            if !previous_has_location {
                p.push(Severity::Error, Source::Bibtex, line, None, None, None);
            }
        }
    }
    p.out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tex(name: &str) -> Vec<Diagnostic> {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/logs")
            .join(name);
        parse_tex(
            &std::fs::read_to_string(path).unwrap(),
            Path::new("/proj"),
            Some("main.tex"),
        )
    }

    fn find<'a>(d: &'a [Diagnostic], needle: &str) -> &'a Diagnostic {
        d.iter()
            .find(|d| d.message.contains(needle))
            .unwrap_or_else(|| panic!("{needle}: {d:#?}"))
    }

    #[test]
    fn errors_with_file_stack_and_hints() {
        let d = tex("errors.txt");
        let e = find(&d, "Undefined control sequence");
        assert_eq!(
            (e.file.as_deref(), e.line),
            (Some("chapters/one.tex"), Some(5))
        );
        assert!(e.context.as_deref().unwrap().contains("\\badmacro") && e.hint.is_some());
        let e = find(&d, "Missing $ inserted");
        assert_eq!((e.file.as_deref(), e.line), (Some("main.tex"), Some(9)));
        let e = find(&d, "Environment itemise undefined");
        assert!(e.hint.as_deref().unwrap().contains("environment"));
        let e = find(&d, "nothere.sty");
        assert!(e.hint.as_deref().unwrap().contains("package"));
        let e = find(&d, "Paragraph ended before");
        assert!(e.context.as_deref().unwrap().contains("Runaway"));
        // A `!` error without file-line information uses the file stack.
        let e = find(&d, "Too many }'s");
        assert_eq!(
            (e.file.as_deref(), e.line),
            (Some("chapters/two.tex"), Some(3))
        );
        assert_eq!(
            d.iter()
                .filter(|d| d.message.contains("Undefined control"))
                .count(),
            1
        );
    }

    #[test]
    fn warnings_boxes_and_wrapping() {
        let d = tex("warnings.txt");
        let r = find(&d, "Reference `sec:missing'");
        assert_eq!((r.severity, r.line), (Severity::Warning, Some(7)));
        assert_eq!(r.file.as_deref(), Some("chapters/one.tex"));
        assert_eq!(find(&d, "Citation `nokey'").line, Some(8));
        let p = find(&d, "natbib:");
        assert!(p.message.contains("continued here"), "{}", p.message);
        assert_eq!(p.line, Some(12));
        let o = find(&d, "Overfull");
        assert_eq!((o.severity, o.line), (Severity::Info, Some(3)));
        let w = find(&d, "a very long warning");
        assert!(
            w.message
                .ends_with("wrapped by TeX at seventy nine columns."),
            "{}",
            w.message
        );
        assert_eq!(find(&d, "Underfull").file.as_deref(), Some("main.tex"));
    }

    #[test]
    fn a_full_width_line_does_not_swallow_the_next_error() {
        let log = format!("{}\n./main.tex:3: Emergency stop.\n", "x".repeat(79));
        let d = parse_tex(&log, Path::new("/proj"), Some("main.tex"));
        assert_eq!(
            (d[0].file.as_deref(), d[0].line),
            (Some("main.tex"), Some(3))
        );
    }

    #[test]
    fn bibliography_logs() {
        let log = "Warning--I didn't find a database entry for \"x\"\n\
                   I was expecting a `,' or a `}'---line 4 of file refs.bib\n : @book{b\n\
                   [12] Biber.pm:1> ERROR - BibTeX subsystem: /tmp/x, line 7, syntax error\n";
        let d = parse_blg(log, Path::new("/proj"));
        assert_eq!(d.len(), 3);
        assert_eq!(
            (d[1].file.as_deref(), d[1].line),
            (Some("refs.bib"), Some(4))
        );
        assert_eq!((d[2].source, d[2].line), (Source::Biber, Some(7)));
    }
}
