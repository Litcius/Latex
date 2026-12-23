//! The layout map against real TeX, checked against what the pages show.
mod common;
use common::*;
use litcius_core::{layout::LayoutMap, BuildStatus, Engine, ProjectInfo};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

const HOOK: &str = include_str!("../src/layout/hook.tex");
const DPI: f64 = 144.0;
/// Allowed difference to the pixels, in PDF points: one pixel is 0.5 pt.
const TOLERANCE: f64 = 1.0;

const COLOURS: [(&str, [u8; 3]); 7] = [
    ("red", [255, 0, 0]),
    ("green", [0, 255, 0]),
    ("blue", [0, 0, 255]),
    ("magenta", [255, 0, 255]),
    ("cyan", [0, 255, 255]),
    ("yellow", [255, 255, 0]),
    ("그림", [255, 128, 0]),
];

fn chunk(png: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    png.extend((data.len() as u32).to_be_bytes());
    let mut crc = flate2::Crc::new();
    crc.update(kind);
    crc.update(data);
    png.extend(kind);
    png.extend(data);
    png.extend(crc.sum().to_be_bytes());
}

/// A 120x80 picture of one colour.
fn png(rgb: [u8; 3]) -> Vec<u8> {
    let (w, h) = (120u32, 80u32);
    let mut rows = Vec::new();
    for _ in 0..h {
        rows.extend([0u8]);
        (0..w).for_each(|_| rows.extend(rgb));
    }
    let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    z.write_all(&rows).unwrap();
    let mut header = [w.to_be_bytes(), h.to_be_bytes()].concat();
    header.extend([8, 2, 0, 0, 0]);
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    chunk(&mut out, b"IHDR", &header);
    chunk(&mut out, b"IDAT", &z.finish().unwrap());
    chunk(&mut out, b"IEND", &[]);
    out
}

fn put_pictures(dir: &Path) {
    for (name, rgb) in COLOURS {
        std::fs::write(dir.join(format!("{name}.png")), png(rgb)).unwrap();
    }
}

const PREAMBLE: &str = "\\usepackage{graphicx,float,subcaption}\n\\usepackage[hidelinks]{hyperref}\n\\usepackage{lipsum}\n";

const BODY: &str = r"\newcommand{\myfig}[1]{\begin{figure}[t]\centering\includegraphics[width=.5\linewidth]{#1}\caption{From a macro}\end{figure}}
\begin{document}
\section{One}\lipsum[1]
\begin{figure}[t]
\centering
\includegraphics[width=0.8\linewidth]{red}
\caption{A red figure with a rather long caption that certainly needs more than one line of the column to be typeset.}
\label{fig:red}
\end{figure}
\lipsum[2-3]
\input{sections/sub}
\myfig{magenta}
\lipsum[4]
\begin{figure*}
\centering
\begin{subfigure}{0.45\textwidth}\centering\includegraphics[width=\linewidth]{green}\caption{Left}\end{subfigure}\hfill
\begin{subfigure}{0.45\textwidth}\centering\includegraphics[width=.6\linewidth,angle=90]{blue}\caption{Right}\end{subfigure}
\caption{Wide}
\label{fig:wide}
\end{figure*}
\lipsum[5]
\begin{figure}[H]
\centering\includegraphics[scale=0.5]{cyan}\includegraphics*[height=1cm]{yellow}
\caption[short]{Here $x^2$ \ref{fig:red}}
\end{figure}
\lipsum[6-12]
\clearpage
\begin{figure}[h]
\includegraphics[width=3cm]{red}\includegraphics[width=2cm]{그림}
\end{figure}
\end{document}
";

/// `\include` writes its own .aux below the output folder.
#[test]
fn included_files_and_bibliography_references_survive_the_pass() {
    if !tex(&["pdflatex", "latexmk", "bibtex"]) {
        return;
    }
    let env = env();
    let main = "\\documentclass{book}\n\\usepackage{graphicx}\n\\begin{document}\n\\include{sections/inc}\n\
                See page~\\pageref{f}, figure~\\ref{f} and \\cite{k}.\n\\bibliographystyle{plain}\n\
                \\bibliography{refs}\n\\end{document}\n";
    let inc = "\\chapter{A}\n\\begin{figure}\n\\includegraphics{red}\n\\caption{C}\\label{f}\n\\end{figure}\n";
    let bib = "@book{k, author={A}, title={T}, publisher={P}, year={2000}}\n";
    let p = env.project(
        "p",
        &[
            ("main.tex", main),
            ("sections/inc.tex", inc),
            ("refs.bib", bib),
        ],
    );
    put_pictures(&env.root.join("p"));
    env.trust_on_windows(&p.id);
    let map = mapped(&env, &p);
    assert_eq!(map.reason, None);
    assert_eq!(map.floats.len(), 1);
    assert_eq!(map.floats[0].file, "sections/inc.tex");
    assert_eq!(map.floats[0].graphics.len(), 1);
}

const SUB: &str = "\\lipsum[1][1-3]\n\\begin{figure}[htbp]\n\\includegraphics[width=3cm]{yellow}\n\\caption{In an input file}\n\\end{figure}\n";

fn source(class: &str) -> String {
    format!("\\documentclass{class}\n{PREAMBLE}{BODY}")
}

fn project(env: &Env, name: &str, main: &str) -> ProjectInfo {
    let p = env.project(name, &[("main.tex", main), ("sections/sub.tex", SUB)]);
    put_pictures(&env.root.join(name));
    env.trust_on_windows(&p.id);
    p
}

fn configure(env: &Env, p: &ProjectInfo, engine: Engine, latexmk: bool) {
    let mut config = p.config.clone();
    config.engine = engine;
    config.use_latexmk = latexmk;
    env.core.project_set_config(&p.id, config).unwrap();
}

fn mapped(env: &Env, p: &ProjectInfo) -> LayoutMap {
    let built = env.core.build_run(&p.id, None).unwrap();
    assert_eq!(built.status, BuildStatus::Success, "{}", built.log);
    let map = env.core.layout_map(&p.id).unwrap();
    assert_eq!(map.pdf_rev, built.pdf_rev, "{:?}", map.reason);
    map
}

fn poppler() -> bool {
    let found = ["pdftoppm", "pdftotext"]
        .iter()
        .all(|t| Command::new(t).arg("-v").output().is_ok());
    if !found {
        let _ = writeln!(std::io::stderr(), "SKIPPED pixel checks: no poppler");
    }
    found
}

/// The pages of a PDF as PPM files.
fn pages(pdf: &Path, into: &Path) -> Vec<Vec<u8>> {
    std::fs::create_dir_all(into).unwrap();
    let status = Command::new("pdftoppm")
        .args(["-r", &DPI.to_string()])
        .arg(pdf)
        .arg(into.join("p"))
        .status()
        .unwrap();
    assert!(status.success());
    let mut files: Vec<PathBuf> = std::fs::read_dir(into)
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    files.sort();
    files.iter().map(|f| std::fs::read(f).unwrap()).collect()
}

fn exported(env: &Env, p: &ProjectInfo) -> PathBuf {
    let pdf = env.root.join(format!("{}.pdf", p.name));
    env.core
        .build_export_pdf(&p.id, &pdf.to_string_lossy())
        .unwrap();
    pdf
}

/// The box of the pixels of one colour, in PDF points, and how many there are.
fn coloured(ppm: &[u8], rgb: [u8; 3]) -> Option<([f64; 4], f64)> {
    let mut parts = ppm.splitn(4, |b| *b == b'\n');
    assert_eq!(parts.next(), Some(&b"P6"[..]));
    let size = std::str::from_utf8(parts.next().unwrap()).unwrap();
    let width: usize = size.split(' ').next().unwrap().parse().unwrap();
    parts.next();
    let (mut b, mut count) = ([usize::MAX, usize::MAX, 0, 0], 0);
    for (i, pixel) in parts.next().unwrap().as_chunks::<3>().0.iter().enumerate() {
        if pixel.iter().zip(rgb).all(|(a, e)| a.abs_diff(e) < 40) {
            let (x, y) = (i % width, i / width);
            b = [b[0].min(x), b[1].min(y), b[2].max(x + 1), b[3].max(y + 1)];
            count += 1;
        }
    }
    let pt = 72.0 / DPI;
    (count > 0).then(|| (b.map(|v| v as f64 * pt), count as f64 * pt * pt))
}

/// Largest difference of an edge between a rectangle and a pixel box.
fn off(r: &litcius_core::PdfRect, b: [f64; 4]) -> f64 {
    [
        r.x - b[0],
        r.y - b[1],
        r.x + r.width - b[2],
        r.y + r.height - b[3],
    ]
    .iter()
    .fold(0.0, |m, v| m.max(v.abs()))
}

struct Word {
    page: u32,
    text: String,
    x: f64,
    y: f64,
    x2: f64,
    y2: f64,
}

fn words(pdf: &Path) -> Vec<Word> {
    let out = Command::new("pdftotext")
        .args(["-bbox"])
        .arg(pdf)
        .arg("-")
        .output()
        .unwrap();
    let mut page = 0;
    let mut found = Vec::new();
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        let line = line.trim();
        if line.starts_with("<page ") {
            page += 1;
        }
        let Some(rest) = line.strip_prefix("<word ") else {
            continue;
        };
        let value = |key: &str| -> f64 {
            let at = rest.split(&format!("{key}=\"")).nth(1).unwrap();
            at.split('"').next().unwrap().parse().unwrap()
        };
        found.push(Word {
            page,
            text: rest.split(['>', '<']).nth(1).unwrap_or("").into(),
            x: value("xMin"),
            y: value("yMin"),
            x2: value("xMax"),
            y2: value("yMax"),
        });
    }
    found
}

/// Compares every box of the map with the rendered pages.
fn check_boxes(env: &Env, p: &ProjectInfo, map: &LayoutMap) -> f64 {
    let pdf = exported(env, p);
    let rendered = pages(&pdf, &env.root.join(format!("{}-pages", p.name)));
    let graphics: Vec<_> = map.floats.iter().flat_map(|f| &f.graphics).collect();
    let (mut worst, mut synctex_best): (f64, Vec<f64>) = (0.0, Vec::new());
    for (name, rgb) in COLOURS {
        for (index, page) in rendered.iter().enumerate() {
            let here: Vec<_> = graphics
                .iter()
                .filter(|g| g.name == name && g.rect.page == index as u32 + 1)
                .collect();
            let Some((pixels, area)) = coloured(page, rgb) else {
                assert!(here.is_empty(), "{name} is not on page {}", index + 1);
                continue;
            };
            assert!(!here.is_empty(), "{name} on page {} is unmapped", index + 1);
            // every mapped box is full of its colour, and nothing else has it
            let union = here.iter().fold(here[0].rect.clone(), |mut u, g| {
                let right = (u.x + u.width).max(g.rect.x + g.rect.width);
                let bottom = (u.y + u.height).max(g.rect.y + g.rect.height);
                (u.x, u.y) = (u.x.min(g.rect.x), u.y.min(g.rect.y));
                (u.width, u.height) = (right - u.x, bottom - u.y);
                u
            });
            let error = off(&union, pixels);
            assert!(error <= TOLERANCE, "{name}: {union:?} vs {pixels:?}");
            let mapped: f64 = here.iter().map(|g| g.rect.width * g.rect.height).sum();
            assert!(
                (mapped - area).abs() < 0.03 * area,
                "{name}: {mapped} {area}"
            );
            worst = worst.max(error);
            if here.len() == 1 {
                let best = env
                    .core
                    .synctex_forward(&p.id, &here[0].file, here[0].line)
                    .unwrap()
                    .iter()
                    .filter(|r| r.page == here[0].rect.page)
                    .map(|r| off(r, pixels))
                    .fold(f64::INFINITY, f64::min);
                synctex_best.push(best);
            }
        }
    }
    let text = words(&pdf);
    let word = |t: &str| text.iter().find(|w| w.text == t).unwrap();
    for f in &map.floats {
        for b in &f.boxes {
            for g in &f.graphics {
                assert!(
                    g.rect.x >= b.x - TOLERANCE
                        && g.rect.y >= b.y - TOLERANCE
                        && g.rect.x + g.rect.width <= b.x + b.width + TOLERANCE
                        && g.rect.y + g.rect.height <= b.y + b.height + TOLERANCE,
                    "{g:?} outside {b:?}"
                );
            }
            // the float begins with its first picture
            let top = f
                .graphics
                .iter()
                .map(|g| g.rect.y)
                .fold(f64::INFINITY, f64::min);
            assert!(
                (top - b.y).abs() <= TOLERANCE,
                "{} {top} {b:?}",
                f.begin_line
            );
        }
    }
    // captions, found by a word only they contain
    for (first, last) in [("red", "typeset."), ("input", "file"), ("macro", "macro")] {
        let (a, z) = (text.iter().rfind(|w| w.text == first).unwrap(), word(last));
        let caption = map
            .floats
            .iter()
            .flat_map(|f| &f.captions)
            .find(|c| c.page == z.page && z.y >= c.y - 3.0 && z.y2 <= c.y + c.height + 3.0)
            .unwrap_or_else(|| panic!("no caption box around {last}"));
        for w in [a, z] {
            assert!(
                w.x >= caption.x - 2.0 && w.x2 <= caption.x + caption.width + 2.0,
                "{}: {caption:?}",
                w.text
            );
        }
    }
    // SyncTeX alone, for comparison: the union of everything it reports for the
    // lines of a float
    let mut floats_off = Vec::new();
    for f in &map.floats {
        let Some(b) = f.boxes.first() else { continue };
        let mut union: Option<[f64; 4]> = None;
        for line in f.begin_line..=f.end_line {
            for r in env.core.synctex_forward(&p.id, &f.file, line).unwrap() {
                if r.page != b.page {
                    continue;
                }
                let u = union.get_or_insert([r.x, r.y, r.x + r.width, r.y + r.height]);
                *u = [
                    u[0].min(r.x),
                    u[1].min(r.y),
                    u[2].max(r.x + r.width),
                    u[3].max(r.y + r.height),
                ];
            }
        }
        floats_off.push(union.map_or(f64::INFINITY, |u| off(b, u)));
    }
    synctex_best.sort_by(f64::total_cmp);
    floats_off.sort_by(f64::total_cmp);
    let _ = writeln!(
        std::io::stderr(),
        "SyncTeX alone: picture boxes (best of those reported) median {:.1} worst {:.1} pt; \
         float boxes median {:.1} worst {:.1} pt",
        synctex_best[synctex_best.len() / 2],
        synctex_best[synctex_best.len() - 1],
        floats_off[floats_off.len() / 2],
        floats_off[floats_off.len() - 1],
    );
    worst
}

fn check_structure(map: &LayoutMap) {
    assert_eq!(map.reason, None);
    let got: Vec<(&str, &str, u32, usize, usize)> = map
        .floats
        .iter()
        .map(|f| {
            (
                f.file.as_str(),
                f.env.as_str(),
                f.begin_line,
                f.boxes.len(),
                f.graphics.len(),
            )
        })
        .collect();
    let at = |file: &str, line| {
        got.iter()
            .find(|g| g.0 == file && g.2 == line)
            .unwrap_or_else(|| panic!("{got:?}"))
    };
    assert_eq!(map.floats.len(), 6, "{got:?}");
    assert_eq!(
        *at("sections/sub.tex", 2),
        ("sections/sub.tex", "figure", 2, 1, 1)
    );
    assert_eq!(at("main.tex", 8).3, 1);
    // the macro's figure is where it was called, not where it was written
    assert_eq!(*at("main.tex", 16), ("main.tex", "figure", 16, 1, 1));
    assert_eq!(*at("main.tex", 18), ("main.tex", "figure*", 18, 1, 2));
    assert_eq!(at("main.tex", 26).4, 2, "[H]");
    assert!(map.files.contains_key("sections/sub.tex"));
}

fn run_accuracy(engine: Engine, latexmk: bool) {
    let tool = engine.name();
    if !tex(&[tool, "latexmk"]) {
        return;
    }
    let env = env();
    let p = project(&env, "p", &source("[twocolumn]{article}"));
    if engine == Engine::Lualatex {
        env.trust(&p.id);
    }
    configure(&env, &p, engine, latexmk);
    let map = mapped(&env, &p);
    check_structure(&map);
    if poppler() {
        let worst = check_boxes(&env, &p, &map);
        let _ = writeln!(std::io::stderr(), "{tool}: worst error {worst:.2} pt");
    }
    // nothing is left in the project, and the export has no trace of the hook
    assert!(!env.root.join("p/.litcius/layout").exists());
}

#[test]
fn boxes_match_the_pages_with_pdflatex() {
    run_accuracy(Engine::Pdflatex, true);
}

#[test]
fn boxes_match_the_pages_without_latexmk_and_with_xelatex() {
    run_accuracy(Engine::Xelatex, false);
}

#[test]
fn boxes_match_the_pages_with_lualatex() {
    run_accuracy(Engine::Lualatex, true);
}

/// Compiles `name`.tex in `dir` plainly and with the hook and compares pixels.
fn neutral(engine: &str, dir: &Path, name: &str) {
    let run = |out: &str, first: Option<&str>| {
        std::fs::create_dir_all(dir.join(out)).unwrap();
        let mut command = Command::new(litcius_core::toolchain::find(engine).unwrap());
        command
            .current_dir(dir)
            .args(["-interaction=nonstopmode", "-halt-on-error"])
            .arg(format!("-output-directory={out}"))
            .arg(format!("-jobname={name}"))
            .arg(match first {
                Some(hook) => format!("\\input{{{hook}}}\\input{{./{name}.tex}}"),
                None => format!("\\input{{./{name}.tex}}"),
            });
        let done = command.output().unwrap();
        assert!(
            done.status.success(),
            "{engine} {name}: {}",
            String::from_utf8_lossy(&done.stdout)
        );
    };
    for _ in 0..3 {
        run("plain", None);
    }
    std::fs::create_dir_all(dir.join("hooked")).unwrap();
    for entry in std::fs::read_dir(dir.join("plain")).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e != "pdf" && e != "log") {
            std::fs::copy(&path, dir.join("hooked").join(path.file_name().unwrap())).unwrap();
        }
    }
    std::fs::write(dir.join("hooked/hook.tex"), HOOK).unwrap();
    run("hooked", Some("hook.tex"));
    let plain = pages(&dir.join(format!("plain/{name}.pdf")), &dir.join("a"));
    let hooked = pages(&dir.join(format!("hooked/{name}.pdf")), &dir.join("b"));
    assert_eq!(plain.len(), hooked.len(), "{engine} {name}: page count");
    for (i, (a, b)) in plain.iter().zip(&hooked).enumerate() {
        assert!(a == b, "{engine} {name}: page {} differs", i + 1);
    }
    let text = |d: &str| {
        words(&dir.join(format!("{d}/{name}.pdf")))
            .iter()
            .map(|w| format!("{} {} {:.4} {:.4}\n", w.page, w.text, w.x, w.y))
            .collect::<String>()
    };
    assert_eq!(text("plain"), text("hooked"), "{engine} {name}: words");
    let boxes = std::fs::read_to_string(dir.join(format!("hooked/{name}.litcbox"))).unwrap();
    assert!(
        boxes.contains("litc1|g|"),
        "{engine} {name}: nothing recorded"
    );
}

const PACKAGES: &str = r"\documentclass{article}
\usepackage{graphicx,longtable,subfig,caption,wrapfig,pdflscape,float,stfloats,xcolor,rotating}
\usepackage[colorlinks]{hyperref}
\usepackage{cleveref,lipsum}
\floatstyle{ruled}\restylefloat{figure}
\captionsetup{font=small,labelfont=bf}
\begin{document}
\listoffigures
\lipsum[1]
\begin{figure}[ht]
\subfloat[One]{\includegraphics[width=.3\textwidth]{red}}\subfloat[Two\label{sf}]{\includegraphics[width=.3\textwidth]{green}}
\caption{Subfig \cref{sf}}\label{a}
\end{figure}
\begin{longtable}{ll}\caption{Long}\\ \endfirsthead
a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\
a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\a&b\\
\end{longtable}
\lipsum[2]
\begin{wrapfigure}{r}{.3\textwidth}\includegraphics[width=\linewidth]{blue}\caption{Wrapped}\end{wrapfigure}
\lipsum[3-4]
\begin{figure}[H]\resizebox{.5\textwidth}{!}{\includegraphics{red}}\caption{H ruled}\end{figure}
\begin{figure}\rotatebox{30}{\includegraphics[width=3cm]{red}}\caption{Rot}\end{figure}
\begin{landscape}
\begin{figure}\includegraphics[width=4cm]{green}\caption{In landscape}\end{figure}
\lipsum[5]
\end{landscape}
See \cref{a} on page~\pageref{a}. \lipsum[6-9]
\begin{figure}[b]\includegraphics[width=4cm]{green}\caption{Bottom}\end{figure}
\end{document}
";

const BEAMER: &str = r"\documentclass{beamer}
\begin{document}
\begin{frame}{A}
\begin{figure}\includegraphics[width=.5\linewidth]{red}\caption{Cap}\end{figure}
\end{frame}
\begin{frame}{B}
\begin{columns}\column{.5\textwidth}\includegraphics<1->[width=\linewidth]{green}
\column{.5\textwidth}\begin{itemize}\item<1-> a\item<2-> b\end{itemize}\end{columns}
\end{frame}
\end{document}
";

#[test]
fn pages_are_the_same_with_the_hook() {
    let engines = ["pdflatex", "xelatex", "lualatex"];
    if !tex(&engines) || !poppler() {
        return;
    }
    let documents = [
        ("article", source("[twocolumn]{article}")),
        ("amsart", source("[twocolumn]{amsart}")),
        ("scrartcl", source("{scrartcl}")),
        (
            "memoir",
            source("[oneside]{memoir}")
                .replace(",subcaption", "")
                .replace(
                    "\\begin{document}",
                    "\\usepackage{subcaption}\n\\begin{document}",
                ),
        ),
        ("packages", PACKAGES.to_string()),
        ("beamer", BEAMER.to_string()),
    ];
    for engine in engines {
        let dir = tempfile::tempdir().unwrap();
        put_pictures(dir.path());
        std::fs::create_dir_all(dir.path().join("sections")).unwrap();
        std::fs::write(dir.path().join("sections/sub.tex"), SUB).unwrap();
        for (name, text) in &documents {
            let work = dir.path().join(name);
            std::fs::create_dir_all(work.join("sections")).unwrap();
            put_pictures(&work);
            std::fs::write(work.join("sections/sub.tex"), SUB).unwrap();
            std::fs::write(work.join(format!("{name}.tex")), text).unwrap();
            neutral(engine, &work, name);
        }
    }
}

fn simple(extra: &str) -> String {
    format!(
        "\\documentclass{{article}}\n\\usepackage{{graphicx}}\n\\begin{{document}}\n{extra}\n\
         \\begin{{figure}}\n\\includegraphics{{red}}\n\\end{{figure}}\n\\end{{document}}\n"
    )
}

#[test]
fn states_without_positions_say_why() {
    if !tex(&["pdflatex", "latexmk"]) {
        return;
    }
    let env = env();
    let p = project(&env, "p", &simple(""));
    let reason = |p: &ProjectInfo| env.core.layout_map(&p.id).unwrap().reason;
    assert_eq!(reason(&p).as_deref(), Some("noBuild"));
    assert_eq!(mapped(&env, &p).reason, None);
    // cached, then out of date as soon as a source changes
    assert_eq!(reason(&p), None);
    env.edit(&p.id, "main.tex", &simple("changed"));
    assert_eq!(reason(&p).as_deref(), Some("stale"));
    env.core.build_clean(&p.id).unwrap();
    assert_eq!(reason(&p).as_deref(), Some("noBuild"));

    // a document that typesets something else when watched is found out
    env.edit(
        &p.id,
        "main.tex",
        &simple("\\ExplSyntaxOn\\cs_if_exist:cT{g__litc_out}{moved\\par}\\ExplSyntaxOff"),
    );
    let map = mapped(&env, &p);
    assert_eq!(map.reason.as_deref(), Some("differs"));
    assert!(map.floats.is_empty());
    // and the build the user sees is still there
    assert!(env.core.build_read_pdf(&p.id).is_ok());

    // one that fails only then costs only the positions
    env.edit(
        &p.id,
        "main.tex",
        &simple("\\ExplSyntaxOn\\cs_if_exist:cT{g__litc_out}{\\undefinedhere}\\ExplSyntaxOff"),
    );
    assert_eq!(mapped(&env, &p).reason.as_deref(), Some("failed"));
}

#[test]
fn a_hostile_document_cannot_point_outside_the_project() {
    if !tex(&["pdflatex", "latexmk"]) {
        return;
    }
    let env = env();
    // writes its own records through the hook's stream
    let forged = "\\ExplSyntaxOn\n\\cs_if_exist:cT{g__litc_out}{\n\
        \\iow_now:cn{g__litc_out}{litc1|b|77|figure|1|/etc/passwd}\n\
        \\iow_now:cn{g__litc_out}{litc1|e|77|2}\n\
        \\iow_now:cn{g__litc_out}{litc1|b|78|figure|1|../../secret.tex}\n\
        \\iow_now:cn{g__litc_out}{litc1|e|78|2}\n\
        \\iow_now:cn{g__litc_out}{litc1|b|1|figure|1|main.tex}\n}\n\\ExplSyntaxOff";
    let p = project(&env, "p", &simple(forged));
    let map = mapped(&env, &p);
    assert_eq!(map.reason, None);
    // id 1 is now declared twice, so neither declaration is believed
    assert!(map.floats.is_empty(), "{:?}", map.floats);
}

/// Extra arguments of a trusted project would override the pass's own flags.
#[test]
fn the_pass_of_a_trusted_project_takes_no_extra_arguments() {
    if !tex(&["pdflatex", "latexmk"]) {
        return;
    }
    let env = env();
    let shell = "\\immediate\\write18{echo x >> ran}";
    let p = project(&env, "p", &simple(shell));
    env.trust(&p.id);
    let mut config = p.config.clone();
    config.extra_args = vec!["-shell-escape".into(), "-output-directory=.".into()];
    env.core.project_set_config(&p.id, config.clone()).unwrap();
    // the build itself follows the trusted configuration into the root
    config.extra_args.pop();
    env.core.project_set_config(&p.id, config).unwrap();
    env.core.build_run(&p.id, None).unwrap();
    let ran = env.root.join("p/ran");
    let before = std::fs::read_to_string(&ran).unwrap();
    env.core.layout_map(&p.id).unwrap();
    assert_eq!(std::fs::read_to_string(&ran).unwrap(), before);
    assert!(!env.root.join("p/main.pdf").exists());
}

#[test]
fn what_a_cut_short_pass_leaves_does_not_cost_ownership_or_leave_the_computer() {
    if !tex(&["pdflatex", "latexmk"]) {
        return;
    }
    let env = env();
    let p = env.own("p", &[("main.tex", &simple(""))]);
    put_pictures(&env.root.join("p"));
    let left = env.root.join("p/.litcius/layout");
    std::fs::create_dir_all(&left).unwrap();
    std::fs::write(left.join("main.aux"), "\\relax").unwrap();
    let zip = env.root.join("p.zip");
    env.core
        .project_export_zip(&p.id, &zip.to_string_lossy())
        .unwrap();
    let back = env
        .core
        .project_import_zip(&zip.to_string_lossy(), &env.path(""), "back")
        .unwrap();
    assert!(!Path::new(&back.root).join(".litcius/layout").exists());
    assert_eq!(mapped(&env, &p).reason, None);
    assert!(!left.exists());
    let mut config = p.config.clone();
    config.build_dir = ".litcius/layout".into();
    assert!(env.core.project_set_config(&p.id, config).is_err());
}

#[test]
fn a_source_changed_during_the_pass_is_stale() {
    if !tex(&["pdflatex", "latexmk"]) {
        return;
    }
    let env = env();
    // the pass alone says it has read the source, then waits for go.flag: no timing
    let slow = "\\ifcsname g__litc_out\\endcsname\\newwrite\\s\\immediate\\openout\\s=started.flag \\immediate\\closeout\\s\\newread\\w\\loop\\openin\\w=go.flag \\ifeof\\w\\repeat\\closein\\w\\fi";
    let p = project(&env, "p", &simple(slow));
    env.core.build_run(&p.id, None).unwrap();
    let (core, id) = (env.core.clone(), p.id.clone());
    let pass = std::thread::spawn(move || core.layout_map(&id).unwrap());
    let started = std::time::Instant::now();
    while !env.root.join("p/.litcius/layout/started.flag").exists() {
        assert!(started.elapsed().as_secs() < 30);
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    env.edit(&p.id, "main.tex", &simple("edited"));
    std::fs::write(env.root.join("p/go.flag"), "").unwrap();
    assert_eq!(pass.join().unwrap().reason.as_deref(), Some("stale"));
    env.edit(&p.id, "main.tex", &simple(slow));
    assert_eq!(env.core.layout_map(&p.id).unwrap().reason, None);
}

#[test]
fn every_picture_records_the_widths_it_could_be_written_against() {
    if !tex(&["pdflatex", "latexmk"]) {
        return;
    }
    let env = env();
    let p = env.own(
        "p",
        &[(
            "main.tex",
            "\\documentclass[twocolumn]{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\begin{figure}[t]\n\\includegraphics[width=2cm]{red}\n\\begin{minipage}{.5\\linewidth}\\includegraphics[width=1cm]{green}\\end{minipage}\n\\end{figure}\nText.\n\\end{document}\n",
        )],
    );
    put_pictures(&env.root.join("p"));
    let map = mapped(&env, &p);
    let [outer, inner] = &map.floats[0].graphics[..] else {
        panic!("{:?}", map.reason);
    };
    assert_eq!(outer.line_width, outer.column_width);
    assert!(outer.text_width > 2.0 * outer.column_width);
    assert!((inner.line_width - outer.line_width / 2.0).abs() < 0.01);
    // a minipage is its own column
    assert_eq!(inner.column_width, inner.line_width);
}

#[cfg(unix)]
#[test]
fn a_link_in_place_of_the_private_folder_is_not_followed() {
    if !tex(&["pdflatex", "latexmk"]) {
        return;
    }
    let env = env();
    let p = project(&env, "p", &simple(""));
    env.trust(&p.id);
    mapped(&env, &p);
    let outside = env.root.join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("keep"), "x").unwrap();
    link_dir(&outside, &env.root.join("p/.litcius/layout"));
    // forget the cached map
    env.core.build_clean(&p.id).unwrap();
    mapped(&env, &p);
    assert!(outside.join("keep").is_file());
    assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 1);
}
