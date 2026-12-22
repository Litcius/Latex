//! Original project templates embedded in the binary.
pub type Template = &'static [(&'static str, &'static str)];

pub fn get(name: &str) -> Option<Template> {
    Some(match name {
        "blank" => &[(
            "main.tex",
            include_str!("../../../templates/blank/main.tex"),
        )],
        "article" => &[
            (
                "main.tex",
                include_str!("../../../templates/article/main.tex"),
            ),
            (
                "references.bib",
                include_str!("../../../templates/article/references.bib"),
            ),
        ],
        "report" => &[
            (
                "main.tex",
                include_str!("../../../templates/report/main.tex"),
            ),
            (
                "chapters/findings.tex",
                include_str!("../../../templates/report/chapters/findings.tex"),
            ),
            (
                "chapters/introduction.tex",
                include_str!("../../../templates/report/chapters/introduction.tex"),
            ),
        ],
        "thesis" => &[
            (
                "main.tex",
                include_str!("../../../templates/thesis/main.tex"),
            ),
            (
                "references.bib",
                include_str!("../../../templates/thesis/references.bib"),
            ),
            (
                "chapters/background.tex",
                include_str!("../../../templates/thesis/chapters/background.tex"),
            ),
            (
                "chapters/conclusion.tex",
                include_str!("../../../templates/thesis/chapters/conclusion.tex"),
            ),
            (
                "chapters/introduction.tex",
                include_str!("../../../templates/thesis/chapters/introduction.tex"),
            ),
        ],
        "lecture-notes" => &[(
            "main.tex",
            include_str!("../../../templates/lecture-notes/main.tex"),
        )],
        "lab-report" => &[(
            "main.tex",
            include_str!("../../../templates/lab-report/main.tex"),
        )],
        "beamer" => &[(
            "main.tex",
            include_str!("../../../templates/beamer/main.tex"),
        )],
        _ => return None,
    })
}

pub const NAMES: [&str; 7] = [
    "blank",
    "article",
    "report",
    "thesis",
    "lecture-notes",
    "lab-report",
    "beamer",
];
