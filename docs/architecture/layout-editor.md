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

## Resizing and the inspector (L1)

Only figures matched with certainty, in files that still hold the compiled text, get handles and
the edit form. `src/features/layout/edit.ts` makes the source edits and `apply.ts` writes them.

* **Edit path.** Before writing, the disk revision, the document revision and the absence of
  unsaved changes are checked against the compiled revision; a refusal changes nothing. Each edit
  is one `applyEdits` on the editor buffer (one undo step there too), followed by a compile. The
  layout history takes an edit back or makes it again only while the files still hold exactly what
  it left. If the compile fails the last PDF stays and the edit can be reverted.
* **Sizes.** The number in front of the unit is scaled, so `\linewidth`, `\columnwidth`,
  `\textwidth`, a macro or a length stays as written. Without a width, `height` or `scale`, a
  fraction of `\linewidth` is written: it is right in one column, two columns, minipages and
  subfigures (there `\columnwidth` is the minipage's own width, not the page's column). The pass
  records all three widths per picture; only `\linewidth` limits a resize. Expressions such as
  `\dimexpr` are refused. Changing the ratio needs an explicit drag with Shift or the lock off.
* **Several pictures.** Each has its own handle. Subfigure boxes are not resized (L3).
* **Keyboard.** Arrow keys on a handle preview, Enter applies, Escape cancels; the inspector also
  has a width field and smaller and larger buttons.
* **Feedback.** After compiling, the requested and actual width and page are compared; the log
  supplies "float too large" and changed placement letters when it has them. A vertical move within
  a page is not reported, and the log lines are not tied to one float by anything but their text.
* **Labels.** A renamed label takes its references in the project with it, in one history step.
  Placement `H` is offered only where the source already has it.
* **Not covered.** Cropping and rotation are not edited. Undo in the source editor after a label
  rename undoes one file at a time.

## Moving a figure (L2)

`move.ts` takes the figure's block, with the comment lines above it and its claim markers, and the
white space on both sides to another gap between the blocks of the same file. Nothing else changes
and moving back gives the same file. A move is refused when the figure does not stand as a block of
its own, a group, conditional or claim is open at either end, it would pass a setting, a definition
the figure uses or an included file, or a paragraph would be split or joined. Moves to another file
are not offered.

`anchors.ts` lists the places next to a paragraph, heading, figure, table, equation or list whose
output is known: figures from the layout pass, the rest from the SyncTeX lines that hold only that
block's output (`layoutLines`). Headers, footers and column boxes are left out; a place without
such a line is not offered. After compiling, the figure is compared with its new neighbours in
reading order. Where LaTeX put it elsewhere, `[h!]`, `[H]` or `\FloatBarrier` are offered, each one
undoable edit, the last two adding their package.

## Columns and compound figures (L3)

Code: `src/features/layout/advanced.ts`.

- `figure` and `figure*`: the inspector renames the environment. Offered only when the layout pass saw
  columns. Refused with `[H]`, inside another environment, and for `figure` inside `multicols`. Going back
  to `figure`, `\textwidth` in picture and subfigure widths becomes `\linewidth`.
- Parts (`subfigure`, `\subfloat`): width, caption, label (references are renamed), exchanging neighbours,
  and the spacing between them where only a recognised spacing command stands there. Parts cannot be
  dragged, and have no artifact links of their own.
- While a picture is resized, guides show the line's edges and middle, and the width snaps to a quarter,
  third, half, two thirds, three quarters or the whole line when within 3 pt.
- Reported: a picture wider than its line, figures overlapping on a page, overfull or too-large warnings
  inside the figure's lines, and a row of relative subfigure widths over 1. Nothing else is detected.
- No journal class is installed where this was built (IEEEtran, elsarticle, revtex, acmart, llncs), so
  none is tested. Two columns were tested with `article` and `twocolumn` only.

