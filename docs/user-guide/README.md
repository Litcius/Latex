# Litcius TeX user guide

[한국어](README.ko.md)

Your project is an ordinary folder of LaTeX files on your computer. No account or
network is needed.

For measurement data, figures and numbers computed from it, see the
[Data Analysis user guide](data-analysis.md).

![Split mode: files, source and PDF](images/workspace.png)

## Install

1. **A TeX distribution.** Litcius TeX compiles with the TeX installed on your computer.
   - Windows: TeX Live or MiKTeX. latexmk also needs Perl, for example Strawberry Perl.
   - macOS: MacTeX, or `brew install --cask mactex-no-gui`.
   - Linux: `sudo apt install texlive-full latexmk`, or your distribution's TeX Live.
2. **Litcius TeX.** There is no published release yet. Use an unsigned installer from
   the project's *Installers* workflow, or build from source with `npm ci` and
   `npx tauri build`.
3. Restart the application after installing TeX. **Check TeX installation** in the
   command palette (Ctrl+Shift+P, Cmd on macOS) shows what was found.

The interface is in English or Korean. It follows the system language; change it
in **Settings**.

## Write your first document

1. **New project**, give it a name and a folder, choose a template.
2. Write. Files are saved automatically; Ctrl+S saves at once.
3. **Compile** (Ctrl+Enter). The PDF appears beside the source.
4. If it fails, open **Problems**, select an error to jump to its line, fix it and
   compile again. The compiler log is in the next tab.
5. Ctrl+Alt+J shows the cursor position in the PDF.

Other ways to start: **Open folder** (any folder with `.tex` files) and
**Import Overleaf ZIP**. To take a project elsewhere, use **Export project as ZIP**
or **Export PDF**.

Keyboard: in the source editor, **Ctrl+M** switches whether Tab inserts a tab or
moves to the next control. Shortcuts can be changed in **Keyboard shortcuts**.

## Visual mode

**Source**, **Visual** and **Split** are in the toolbar. Visual mode edits the same
file as blocks: headings, paragraphs, lists, equations, tables and figures. Type
`/` in an empty block or after a space to insert a block. What it cannot show safely stays as
source, unchanged. In Split mode, the button at the right of the tab row switches
the editor between source and visual.

## Tables, equations, figures, plots, diagrams

Put the cursor where you want the object and use **Insert**. To change one, put
the cursor inside it and choose **Edit visually** (Ctrl+Alt+V). Each builder shows
the LaTeX it will write and adds missing packages when you apply.

- **Table**: edit cells, merge, borders, alignment; import CSV, TSV or XLSX, or
  paste from a spreadsheet.
- **Equation**: type visually or in LaTeX; symbol palette and your own snippets.
- **Figure**: add images (PNG, JPEG, PDF; SVG must be converted first), sub-figures,
  crop, width, caption.
- **Plot**: choose a CSV or TSV file of the project; line, scatter, bar or histogram
  as PGFPlots code.
- **Diagram**: shapes and connectors as TikZ code.

![Plot builder](images/plot.png)

Plots and diagrams can be exported to `exports/` as SVG, PNG or PDF. SVG and PNG
are copies of the preview; PDF is compiled with your TeX.

## References and symbols

The **Bibliography** sidebar adds, edits and searches entries of your `.bib` files,
imports BibTeX text or files, inserts citations and renames keys everywhere. DOI
lookup sends the DOI to doi.org / Crossref, only when you ask.

**Symbols and nomenclature** keeps a list of symbols and abbreviations and writes
it into the document. **References and problems check** finds missing labels,
citations and files without compiling.

## GitHub sync and conflicts

Optional. Sign in under **Settings** with the code shown, or with a personal access
token (`repo` scope). Then create a private repository with a new project, or use
**Connect to GitHub** for an existing one.

Every save is committed. Manual saves are uploaded at once, automatic saves are
grouped (20 seconds of quiet, at most 2 minutes). Offline, commits wait and are
uploaded later. The status bar shows the state; **History** shows earlier versions.

If the same lines changed here and on GitHub, sync pauses and nothing is
overwritten. Open the conflict from the status bar and, for each file, keep this
computer's version, keep GitHub's, or edit a combined one.

![Resolving a conflict](images/conflict.png)

## Recovery

- After a crash, reopening the project offers the unsaved text next to the file on
  disk: restore or discard it.
- If another program changes a file you are editing, you choose which version to
  keep or merge them.
- **Snapshots** are local copies of the whole project. Restoring one first saves the
  current state as a snapshot.

## Trust

A project you did not write can contain commands that act on your computer.
Projects are not trusted at first: shell escape, `.latexmkrc`, extra compiler
arguments, LuaLaTeX and Tectonic are not available. Trust a project in **Build
settings** only if you trust its authors.

On Windows, with MiKTeX and with TeX Live 2026 or later, TeX cannot stop a
document from reading files outside its folder: a document you trust can read
other files on this computer while compiling. A bibliography built with Biber
(biblatex) can also run code, so a trusted document that uses it can run any
program on this computer. In these cases an untrusted project is not
compiled; you are told why and asked whether to trust it.

Projects you created in Litcius on this computer need no trust as long as
Litcius wrote every file in them. Adding or importing files, syncing changes
from another computer, editing them in another program or linking files from a
research workspace (which copies them in) ends this.

Trust is not a sandbox. See [SECURITY.md](../../SECURITY.md).
