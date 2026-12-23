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
2. **Litcius TeX.** Use an unsigned installer from the project's *Releases* page.
   If a release there has no files attached yet, use a file the organiser gave you,
   or [build from source](../../README.md#build-from-source).
3. If TeX is missing, the start screen says so. After installing it choose
   **Check again**; a restart is needed only if it was installed in an unusual folder.
   **Check TeX installation** shows what was found.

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

### Citing from Zotero

With Zotero (7 or later) running, turn on **Settings, Advanced, Allow other
applications on this computer to communicate with Zotero**. In Source or Visual
mode put the cursor where the citation goes and press **Ctrl+Alt+C** (Cmd+Alt+C
on macOS), or run **Cite from Zotero**. Type a title, author or year, move with
the arrows and press **Enter**. **Shift+Enter** chooses several. Inside an existing
`\cite` the keys are added to it.

Entries you do not have yet are added to your `.bib` file (or a new
`references.bib`, which you then load with `\bibliography` or
`\addbibresource`). Undo takes back the citation; the entry stays until you undo
it in the `.bib` file. Each added entry has a `litcius-zotero` field, which
BibTeX ignores; keep it so it can be updated.

**Update from Zotero** (under **Bibliography**) shows what differs and changes
nothing until you choose. An entry you edited is not ticked.

Limits: not yet tried with a real Zotero. EndNote is not supported. Citations are
ordinary `\cite` commands: page numbers and the style are set in LaTeX.

## Research results, provenance and claims

This continues the water-cooling experiment of the
[Data Analysis guide](data-analysis.md): the workspace holds the data and the
published results, and your manuscript is in its folder `paper`.

### The research panel

Open `paper` with **Open folder** and choose the **Research artifacts** tab. The
workspace is one folder up, so choose **Review access…** and allow it: nothing
there is read before that. Each published result is listed with its state.
**Insert** on `cooling-s-fit-macros` asks which value you want (choose
`\coolingRate`); **Insert** on `cooling-curve` writes a figure environment. The
files are copied into `paper/linked/` and the copies are updated before a build.
A result whose file was edited by hand is shown as *Conflicting*.

### Where a number or figure comes from

Put the cursor on the line that includes the figure and press **Ctrl+Alt+P**
(macOS: Cmd+Alt+P), or use **Show provenance** on a Visual block or in the PDF's
context menu. You see the data, the processing and the software recorded for it,
and whether each input is unchanged since. What was not recorded is shown as *not
recorded*.

### Linking a sentence to its evidence

The application cannot know which sentences depend on a result, so you say it.
Put the cursor in the paragraph that states the cooling coefficient (or select
part of it), press **Ctrl+Alt+K**, tick the result and the value, and choose
**Link**. Two comment lines, `%litcius:begin:…` and `%litcius:end:…`, mark the
passage in the file; they do not print. The record is kept in the workspace.

### When the data change

Import the new version and choose **Regenerate all** in Data Analysis, then open
the **Impact and claims** tab in Litcius TeX. It lists what changed, with the
previous and current value when the previous one was kept, and the passages to
look at, such as *Review required*. Read the sentence, correct it if the
conclusion changed, choose **Mark as reviewed**, and compile. Reviewing records
that you looked; it does not check that the sentence is right. A passage whose
evidence is in conflict cannot be marked until the result is published again.

In Visual mode the markers are hidden. A change that would move a comment or a
marker away from the words around it is refused: use **Edit source** for that
block. If a marker is deleted, the claim asks you to restore it; nothing is moved
by itself. Undoing a new link removes the markers but not the record, which the
list then shows with **Remove the leftover record**.

## Preparing a publication

These need a research workspace and are buttons in the **Research artifacts**
panel (also in the command palette).

### Supporting Information

**Supporting Information…** writes `supplementary/si.tex` from what the workspace
records. Choose the sections, their order and their results, look with
**Preview**, then **Generate**. What is not recorded is listed for you and never
filled in. Write your own text after a section; it is kept. A section you edited
stays as it is unless you choose to replace it. **Compile it** shows the PDF of
this document without changing your main document. A project opened in a
subfolder of the workspace cannot compile it.

Limits: data listings, spectra, simulation results and scripts are not covered,
and it is not updated by itself when data change.

### Publication snapshots

**Publication snapshots…** records the manuscript, data and results under a name,
for example at submission. **Verify** compares the files with the record,
**Restore** writes a copy into a new folder, and your workspace is not changed.

Limits: unsaved text is not included. Data kept by hash only, and very large
files, are not in the snapshot, so reproducing needs the originals. Verification
finds accidental changes and most edits; it is not proof against tampering.

### Comparing

Open a snapshot and choose **Show differences**, against the workspace now or
another snapshot. It lists changed data, processing, values, files, claims and
software, with the recorded cause where there is one. It says what changed, not
whether a result is right. Figures are not compared by sight, and table rows are
compared by position.

### Check before submitting

**Check before submitting…** lists errors, warnings and information, such as
out-of-date results, broken references, unresolved citations and claims to
review, and takes you to the place. It compiles nothing, checks units only for
being present and cannot judge the science. No error does not mean the work is
right.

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
