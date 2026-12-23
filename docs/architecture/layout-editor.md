# PDF layout editor

[Specification](../specification/pdf-layout-editor.md). This note records the
L0 decision: how a place on a page is connected with the source.

## Decision

Positions come from a second, private compilation with instrumentation added on
the command line. SyncTeX stays what it was, for navigation only.

| | SyncTeX alone | Added at compile time |
| --- | --- | --- |
| Picture boxes (error against rendered pixels) | median 0.4 pt, worst 63 pt, and only with the right box picked by comparing with the pixels | worst 0.48 pt |
| Whole float boxes | median 23 to 55 pt, worst 251 pt | top and pictures within 1 pt |
| Knows which box is a float, a picture or a caption | no | yes |
| Source of a box | a line | environment, lines and `\includegraphics` argument |

Measured with TeX Live 2023 and pdflatex, xelatex and lualatex on a two-column
article with floats, `figure*`, subfigures, `[H]`, an `\input` file, a macro,
repeated and non-ASCII picture names (`crates/core/tests/layout.rs`, 144 dpi,
one pixel is 0.5 pt). The float box's sides and bottom are not checked against
pixels, only that they enclose the pictures and that its top meets them.

## How it works

1. After a successful build, the files the compiler reads back (`.aux`, `.bbl`,
   `.toc`, ...) and the revisions of the sources are copied to the application's
   data folder, outside the project.
2. `layoutMap` compiles once into `.litcius/layout` with
   `crates/core/src/layout/hook.tex` read before the root document. No tool such
   as BibTeX or latexmk runs.
3. The hook saves positions with `\savepos` and writes them with deferred
   writes, which take no room on the page. Float boxes are wrapped in a box of
   the same size when LaTeX files them; `\includegraphics` (graphicx) and
   `\caption` are wrapped the same way.
4. The result is used only if its SyncTeX vertical boxes, glue and kerns match
   those of the build the user sees. Otherwise the reason is `differs` and
   nothing is outlined. A document that cannot take the hook gives `failed`.
5. The frontend matches each float with a `figure` environment found by the
   lossless parser at the same file and lines, and its pictures by name. Any
   doubt makes the element unsupported; a changed file makes it stale.

The project, the exported archive and the user's PDF never contain the hook.

## Pages are unchanged

Rendered pages and word positions are identical with and without the hook for
article (two-column), amsart, scrartcl, memoir, beamer and a document with
longtable, subfig, caption, wrapfig, lscape, float styles, stfloats,
rotating, hyperref and cleveref, with all three engines. Each breakage found
while writing the hook changed pixels in this test or the SyncTeX comparison.

## Trust

The second compilation runs under the build's restrictions and always without
shell escape. The side file is written while the document runs, so it is
untrusted: bounded in size and count, paths confined to the project, boxes
confined to their page, ids declared twice discarded. A document can still
misplace its own outlines. It cannot name a source outside its parsed `figure`
environments, so a later edit changes only a figure the user sees named with
its file and line.

## Limits

- Figures only. Tables, equations, `wrapfigure`, `sidewaysfigure`, custom
  float environments and drawings are not outlined. Subfigures are not separate
  elements; their pictures are.
- Figures written by macros, scaled or rotated from outside, on `lscape` pages,
  or sharing lines are unsupported.
- Caption boxes are the lines between the first and last baseline, as wide as
  the line width, centred on the float.
- `\mag`, Tectonic, plain `graphics` without `graphicx` and LaTeX older than
  2021 give no positions. Documents that need shell escape may give `failed`.
- A `[H]` float restyled by `float` has no float box, only its pictures.
- Not run: Windows, macOS, TeX Live 2026, IEEEtran, elsarticle, REVTeX, acmart
  (not installed), the desktop shell.

## For L1

Edits are `TextEdit`s on the figure's range, applied with `editFile` so that
undo, autosave and conflicts work as elsewhere; `parseFigure` and
`replaceFigure` already rewrite width and placement. L1 must re-check the
file's revision at the moment of the edit, then compile and ask for the map
again. Width handles need the column and text widths, which the hook should
record.
