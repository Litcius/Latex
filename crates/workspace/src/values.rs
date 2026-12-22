//! Numeric values and the portable LaTeX macros generated from them.
use crate::error::{Error, Result};
use crate::model::{Document, Extra};
use crate::{fsio, validate};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::fmt::Write as _;

const MAX_VALUES: usize = 10_000;

/// One named result. Numbers are decimal strings so no digit is lost.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NumericValue {
    /// The LaTeX macro name, without the backslash.
    pub name: String,
    pub value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uncertainty: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sample_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

impl NumericValue {
    pub fn new(name: &str, value: &str) -> Self {
        Self {
            name: name.into(),
            value: value.into(),
            unit: None,
            uncertainty: None,
            sample_count: None,
            description: None,
            extra: Extra::new(),
        }
    }

    /// Every macro this value defines, with its LaTeX body.
    fn macros(&self) -> Vec<(String, String)> {
        let mut out = vec![(self.name.clone(), number(&self.value))];
        if let Some(unit) = &self.unit {
            out.push((format!("{}Unit", self.name), escape_unit(unit)));
        }
        if let Some(u) = &self.uncertainty {
            out.push((format!("{}Uncertainty", self.name), number(u)));
        }
        if let Some(n) = self.sample_count {
            out.push((format!("{}Count", self.name), n.to_string()));
        }
        out
    }
}

/// A `*.values.json` document.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValueSet {
    pub schema_version: String,
    pub values: Vec<NumericValue>,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Document for ValueSet {
    const KIND: validate::Kind = validate::Kind::Values;
    fn schema_version(&self) -> &str {
        &self.schema_version
    }
}

impl ValueSet {
    pub fn new(values: Vec<NumericValue>) -> Self {
        Self {
            schema_version: crate::SCHEMA_VERSION.into(),
            values,
            extra: Extra::new(),
        }
    }

    /// All macro names this set defines.
    pub fn macro_names(&self) -> impl Iterator<Item = String> + '_ {
        self.values
            .iter()
            .flat_map(|v| v.macros().into_iter().map(|(name, _)| name))
    }

    /// The LaTeX file for this set. `key` identifies the file (use its
    /// workspace-relative path): a second `\input` of it does nothing, while a
    /// macro already defined by anything else is a LaTeX error.
    pub fn to_latex(&self, key: &str) -> Result<String> {
        self.to_json()?;
        let guard = format!(
            "litcius@values@{}",
            &fsio::hash_bytes(key.as_bytes())[7..23]
        );
        let mut out = String::from("% Generated from numeric values. Edits will be lost.\n");
        let _ = writeln!(out, "\\ifcsname {guard}\\endcsname\\else");
        let _ = writeln!(out, "\\expandafter\\def\\csname {guard}\\endcsname{{}}%");
        for (name, body) in self.values.iter().flat_map(NumericValue::macros) {
            let _ = writeln!(out, "\\newcommand{{\\{name}}}{{{body}}}");
        }
        out.push_str("\\fi\n");
        Ok(out)
    }
}

/// Macro names defined by more than one of the sets.
pub fn collisions<'a>(sets: impl IntoIterator<Item = &'a ValueSet>) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut twice = BTreeSet::new();
    for name in sets.into_iter().flat_map(ValueSet::macro_names) {
        if !seen.insert(name.clone()) {
            twice.insert(name);
        }
    }
    twice.into_iter().collect()
}

/// TeX primitives and LaTeX commands a value may not be named after. LaTeX
/// itself still rejects any other existing command through `\newcommand`.
pub const RESERVED_MACROS: &[&str] = &[
    "AA",
    "AE",
    "Alph",
    "Big",
    "Bigg",
    "Biggl",
    "Biggr",
    "Bigl",
    "Bigr",
    "Box",
    "Diamond",
    "Delta",
    "Gamma",
    "H",
    "Huge",
    "L",
    "LARGE",
    "LaTeX",
    "Lambda",
    "Large",
    "O",
    "OE",
    "Omega",
    "P",
    "Phi",
    "Pi",
    "Pr",
    "Psi",
    "Re",
    "Roman",
    "S",
    "Sigma",
    "TeX",
    "Theta",
    "Upsilon",
    "Xi",
    "Im",
    "aa",
    "ae",
    "alpha",
    "approx",
    "arabic",
    "arg",
    "author",
    "b",
    "bar",
    "baselineskip",
    "begin",
    "beta",
    "bf",
    "bibitem",
    "bibliography",
    "big",
    "bigskip",
    "box",
    "c",
    "caption",
    "catcode",
    "cdot",
    "centering",
    "chapter",
    "char",
    "chi",
    "cite",
    "clearpage",
    "color",
    "cos",
    "count",
    "cr",
    "csname",
    "d",
    "date",
    "day",
    "def",
    "deg",
    "delta",
    "det",
    "dim",
    "dimen",
    "div",
    "documentclass",
    "dot",
    "edef",
    "else",
    "em",
    "emph",
    "epsilon",
    "eta",
    "exp",
    "expandafter",
    "fbox",
    "fi",
    "font",
    "footnote",
    "frac",
    "fussy",
    "gamma",
    "gdef",
    "ge",
    "global",
    "hat",
    "hbox",
    "hfill",
    "hline",
    "hom",
    "hspace",
    "huge",
    "i",
    "if",
    "ifcase",
    "ifnum",
    "ifx",
    "in",
    "include",
    "includegraphics",
    "indent",
    "inf",
    "input",
    "int",
    "iota",
    "it",
    "item",
    "j",
    "jobname",
    "kappa",
    "ker",
    "kern",
    "l",
    "label",
    "lambda",
    "large",
    "le",
    "left",
    "let",
    "lg",
    "lim",
    "liminf",
    "limsup",
    "line",
    "linewidth",
    "ln",
    "log",
    "long",
    "loop",
    "lower",
    "makebox",
    "maketitle",
    "mark",
    "mathbf",
    "mathrm",
    "max",
    "mbox",
    "medskip",
    "message",
    "min",
    "month",
    "mu",
    "multicolumn",
    "newcommand",
    "newline",
    "newpage",
    "nocite",
    "noindent",
    "normalsize",
    "nu",
    "number",
    "o",
    "oe",
    "omega",
    "or",
    "outer",
    "output",
    "over",
    "overline",
    "pageref",
    "par",
    "paragraph",
    "parbox",
    "part",
    "partial",
    "phi",
    "pi",
    "pm",
    "prime",
    "prod",
    "protect",
    "psi",
    "put",
    "raise",
    "read",
    "ref",
    "relax",
    "renewcommand",
    "rho",
    "right",
    "rm",
    "roman",
    "rule",
    "section",
    "sf",
    "sigma",
    "sin",
    "sl",
    "sloppy",
    "small",
    "smallskip",
    "space",
    "sqrt",
    "string",
    "subsection",
    "sum",
    "sup",
    "t",
    "tableofcontents",
    "tan",
    "tau",
    "text",
    "textbf",
    "textit",
    "textwidth",
    "the",
    "theta",
    "tilde",
    "times",
    "tiny",
    "title",
    "to",
    "today",
    "tt",
    "u",
    "unit",
    "upsilon",
    "usepackage",
    "v",
    "value",
    "vbox",
    "vec",
    "vfill",
    "vspace",
    "write",
    "xdef",
    "xi",
    "year",
    "zeta",
];

/// ASCII letters only, at most 64, not reserved and not starting with `end`
/// (`\newcommand` refuses those).
pub fn check_macro_name(name: &str) -> Result<()> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && name.bytes().all(|b| b.is_ascii_alphabetic())
        && !name.starts_with("end")
        && !RESERVED_MACROS.contains(&name);
    if ok {
        Ok(())
    } else {
        Err(Error::input(format!("invalid macro name {name:?}")))
    }
}

pub(crate) struct Decimal<'a> {
    mantissa: &'a str,
    exponent: Option<&'a str>,
}

/// `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]{1,4})?`, at most 100 characters.
pub(crate) fn decimal(s: &str) -> Option<Decimal<'_>> {
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let (mantissa, exponent) = match s.split_once(['e', 'E']) {
        Some((m, e)) => (m, Some(e)),
        None => (s, None),
    };
    let unsigned = mantissa.strip_prefix('-').unwrap_or(mantissa);
    let (int, fraction) = match unsigned.split_once('.') {
        Some((i, f)) => (i, Some(f)),
        None => (unsigned, None),
    };
    let ok = s.len() <= 100
        && digits(int)
        && (int == "0" || !int.starts_with('0'))
        && fraction.is_none_or(digits)
        && exponent.is_none_or(|e| {
            let e = e.strip_prefix(['+', '-']).unwrap_or(e);
            digits(e) && e.len() <= 4
        });
    ok.then_some(Decimal { mantissa, exponent })
}

/// Plain digits where possible; `\ensuremath` for signs and powers of ten.
fn number(s: &str) -> String {
    // Empty is unreachable after validation.
    latex_number(s).unwrap_or_default()
}

/// A decimal string as values are written in LaTeX, or `None` if `s` is not one.
pub fn latex_number(s: &str) -> Option<String> {
    let d = decimal(s)?;
    Some(match d.exponent {
        Some(e) => {
            let (sign, digits) = match e.strip_prefix('-') {
                Some(rest) => ("-", rest),
                None => ("", e.strip_prefix('+').unwrap_or(e)),
            };
            let digits = digits.trim_start_matches('0');
            let (sign, digits) = if digits.is_empty() {
                ("", "0")
            } else {
                (sign, digits)
            };
            format!(
                "\\ensuremath{{{}\\times 10^{{{sign}{digits}}}}}",
                d.mantissa
            )
        }
        None if d.mantissa.starts_with('-') => format!("\\ensuremath{{{}}}", d.mantissa),
        None => d.mantissa.to_string(),
    })
}

/// Escapes plain text for LaTeX. Characters outside the handled set are kept;
/// scripts such as Hangul need a Unicode engine and fonts in the document.
pub fn escape_latex(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\textbackslash{}"),
            '{' | '}' | '$' | '&' | '#' | '_' | '%' => {
                out.push('\\');
                out.push(c);
            }
            '^' => out.push_str("\\textasciicircum{}"),
            '~' => out.push_str("\\textasciitilde{}"),
            '<' => out.push_str("\\textless{}"),
            '>' => out.push_str("\\textgreater{}"),
            '|' => out.push_str("\\textbar{}"),
            '"' => out.push_str("\\textquotedblright{}"),
            // Braces keep `-{}-` from forming dashes.
            '-' if out.ends_with('-') => out.push_str("{}-"),
            '°' => out.push_str("\\textdegree{}"),
            'µ' | 'μ' => out.push_str("\\ensuremath{\\mu}"),
            '\u{3a9}' | '\u{2126}' => out.push_str("\\ensuremath{\\Omega}"),
            '·' => out.push_str("\\textperiodcentered{}"),
            '×' => out.push_str("\\texttimes{}"),
            '±' => out.push_str("\\textpm{}"),
            '−' => out.push_str("\\textminus{}"),
            '²' => out.push_str("\\textsuperscript{2}"),
            '³' => out.push_str("\\textsuperscript{3}"),
            c if c.is_control() => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

/// Like [`escape_latex`], but `^2`, `^-1` and `^{-1}` become superscripts.
/// A unit as values are written in LaTeX; `m^-1` becomes a superscript.
pub fn escape_unit(unit: &str) -> String {
    let mut out = String::new();
    let mut parts = unit.split('^');
    out.push_str(&escape_latex(parts.next().unwrap_or("")));
    for part in parts {
        let (body, braced) = match part.strip_prefix('{') {
            Some(rest) => (rest, true),
            None => (part, false),
        };
        let sign = usize::from(body.starts_with('-'));
        let digits = body[sign..].bytes().take_while(u8::is_ascii_digit).count();
        let end = sign + digits;
        if digits > 0 && (!braced || body[end..].starts_with('}')) {
            let minus = if sign == 1 { "\\textminus{}" } else { "" };
            let _ = write!(out, "\\textsuperscript{{{minus}{}}}", &body[sign..end]);
            out.push_str(&escape_latex(&body[end + usize::from(braced)..]));
        } else {
            out.push_str("\\textasciicircum{}");
            out.push_str(&escape_latex(part));
        }
    }
    out
}

pub(crate) fn check(o: &Map<String, Value>) -> Result<()> {
    let bad = |m: String| Err(Error::input(m));
    let Some(list) = o.get("values").and_then(Value::as_array) else {
        return bad("values must be an array".into());
    };
    if list.len() > MAX_VALUES {
        return bad("too many values".into());
    }
    let mut names = BTreeSet::new();
    for item in list {
        let Some(v) = item.as_object() else {
            return bad("each value must be an object".into());
        };
        let text = |key: &str| match v.get(key) {
            None => Ok(None),
            Some(Value::String(s)) => Ok(Some(s.as_str())),
            Some(_) => Err(Error::input(format!("{key} must be a string"))),
        };
        let Some(name) = text("name")? else {
            return bad("name is required".into());
        };
        check_macro_name(name)?;
        let Some(value) = text("value")? else {
            return bad(format!("{name}: value is required"));
        };
        if decimal(value).is_none() {
            return bad(format!("{name}: {value:?} is not a decimal string"));
        }
        if let Some(u) = text("uncertainty")? {
            if decimal(u).is_none() || u.starts_with('-') {
                return bad(format!("{name}: bad uncertainty {u:?}"));
            }
        }
        if text("unit")?.is_some_and(|u| u.len() > 200) {
            return bad(format!("{name}: unit too long"));
        }
        text("description")?;
        if v.get("sampleCount").is_some_and(|n| n.as_u64().is_none()) {
            return bad(format!(
                "{name}: sampleCount must be a non-negative integer"
            ));
        }
        let mut defined = vec![name.to_string()];
        for (key, suffix) in [
            ("unit", "Unit"),
            ("uncertainty", "Uncertainty"),
            ("sampleCount", "Count"),
        ] {
            if v.contains_key(key) {
                defined.push(format!("{name}{suffix}"));
            }
        }
        for name in defined {
            if !names.insert(name.clone()) {
                return bad(format!("macro \\{name} is defined twice"));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_and_units_render() {
        assert_eq!(number("0.103500"), "0.103500");
        assert_eq!(number("-2.5"), "\\ensuremath{-2.5}");
        assert_eq!(number("1.20e-05"), "\\ensuremath{1.20\\times 10^{-5}}");
        assert_eq!(number("3E+00"), "\\ensuremath{3\\times 10^{0}}");
        for bad in [
            "", "1.", ".5", "01", "+1", "1e", "NaN", "1,5", " 1", "1e99999",
        ] {
            assert!(decimal(bad).is_none(), "{bad}");
        }
        assert_eq!(
            escape_unit("m s^-2"),
            "m s\\textsuperscript{\\textminus{}2}"
        );
        assert_eq!(
            escape_unit("deg^{-1}_x"),
            "deg\\textsuperscript{\\textminus{}1}\\_x"
        );
        assert_eq!(escape_unit("a^b"), "a\\textasciicircum{}b");
        assert_eq!(escape_unit("x^{2"), "x\\textasciicircum{}\\{2");
    }
}
