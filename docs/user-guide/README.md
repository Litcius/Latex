# Litcius TeX user guide

[한국어](README.ko.md) · [Install](install.md) · [README](../../README.md) · [Data Analysis guide](data-analysis.md)

For researchers who write papers in LaTeX and have not used the application
before. It follows the order of the work. Written for 0.2.4-beta.1.

Your project is an ordinary folder of LaTeX files on your computer. No account or
network is needed. This is an early version: **work on a copy of an important
manuscript.**

## Contents

1. [Quick start](#quick-start)
2. [First document: from a template to a PDF](#first-document-from-a-template-to-a-pdf)
3. [A tour of the screen](#a-tour-of-the-screen)
4. [Source and visual mode](#source-and-visual-mode)
5. [Tables, equations, figures, plots, diagrams](#tables-equations-figures-plots-diagrams)
6. [Move and resize figures in the PDF](#move-and-resize-figures-in-the-pdf)
7. [References](#references)
8. [Citing from Zotero](#citing-from-zotero)
9. [Using results from Data Analysis](#using-results-from-data-analysis)
10. [Preparing a submission](#preparing-a-submission)
11. [GitHub: save, sync, conflicts](#github-save-sync-conflicts)
12. [Recovery](#recovery)
13. [Trust](#trust)
14. [Shortcuts](#shortcuts)
15. [Troubleshooting](#troubleshooting)
16. [Known limits](#known-limits)

## Quick start

1. **Install** TeX and Litcius TeX: see [Install](install.md).
2. **First document**: **New project**, choose **Article**, write, **Compile**
   (Ctrl+Enter). ([More](#first-document-from-a-template-to-a-pdf))
3. **Cite from Zotero**: with Zotero running and access allowed, press
   **Ctrl+Alt+C** in your text, search, Enter. ([More](#citing-from-zotero))
4. **Analyse data**: publish a result in [Data Analysis](data-analysis.md) and
   insert it from the **Research artifacts** tab.
   ([More](#using-results-from-data-analysis))

## First document: from a template to a PDF

1. Choose **New project** on the start screen.
2. Set **Project name** and **Create inside folder**, and choose a template. For a
   paper take **Article**: it has sections, an abstract and a bibliography. Choose
   **Create project**.
3. Write. Files are saved automatically; Ctrl+S saves at once.
4. **Compile** (Ctrl+Enter). The PDF appears on the right.
5. If it fails, select an error in **Problems** to go to its line, fix it and
   compile again. The original messages are in **Compiler log**.

Other ways to start:

- **Open folder**: any folder with `.tex` files.
- **Import Overleaf ZIP**: a ZIP downloaded from Overleaf.

A ZIP can also go into an open project: drop it on **Files** and choose
**Unpack**, or right-click a ZIP that is already there and choose **Unpack here**.

To take work elsewhere, use **Export project as ZIP** or **Export PDF**.

For **Korean text**, add `\usepackage{kotex}` to the preamble; TeX must have kotex.

## A tour of the screen

![Split mode: files, source and PDF](images/workspace.png)

**Tabs on the left**

| Tab | Holds |
| --- | --- |
| Files | The project's files |
| Outline | Sections and subsections |
| Search | Search in the whole project |
| References and problems check | Missing labels, citations and files, without compiling |
| Bibliography | `.bib` entries and Zotero |
| Symbols and nomenclature | Symbols and abbreviations |
| Research artifacts | Results from Data Analysis, preparing a submission |
| Impact and claims | Sentences to look at after data changed |
| Snapshots | Local copies of the project |
| GitHub history | Earlier versions |

**Toolbar**: the **Insert** menu, **Source / Visual / Split**, writing mode,
**Compile**, **Auto** (compile after each save), build settings, settings.

**Bottom**: **Problems** and **Compiler log** (Ctrl+J), and the status bar (saving
and GitHub state).

**PDF pane**: pages, zoom, find in PDF, print, export. Ctrl+Alt+J shows the cursor
position in the PDF.

Cannot find something? Press **Ctrl+Shift+P** and type its name.

## Source and visual mode

- **Source**: plain LaTeX.
- **Visual**: the same file as blocks: headings, paragraphs, lists, equations,
  tables, figures. Type `/` in an empty block or after a space to insert a block.
- **Split**: editor and PDF side by side. The button at the right of the tab row
  switches the editor between source and visual.

![Visual mode](images/visual.png)

What Visual mode cannot show safely stays as source. If a change is refused, use
**Edit source** for that block.

Visual mode shows what the PDF will print: equation, figure and table numbers,
references, and `[1]` for citations in numeric styles. Hover to see the key;
click a reference or citation to go to its target, or a link to open or copy it.
`? key` means nothing in the project has that name. Where the source alone does
not say the number (included files, unusual classes or counters), the number of
the last successful build is used, and without one the key stays; an equation
then shows none. `thebibliography` is shown as a numbered list. `\textcolor`
with xcolor's base colours, `\definecolor` or mixes such as `blue!50` is coloured
text you can edit (adjusted to stay readable on screen; the source is unchanged).
Spacing commands and `~` appear as space with a faint mark, so that you can
select and delete them.

Pictures written in LaTeX (TikZ and pgfplots, tikz-cd, circuitikz, chemfig) are
drawn by your own TeX after the document's preamble, with the source folded
underneath; **Edit source** changes it. This applies to a block that holds only
pictures, not to one that mixes them with text, subfigures or unfamiliar
commands. `\chemfig` inside a sentence is drawn too. It needs TeX installed (not
Tectonic), and trust where compiling needs it. Settings can turn it off.

In the source editor, **Ctrl+M** switches whether Tab inserts a tab or moves to
the next control.

## Tables, equations, figures, plots, diagrams

Put the cursor where the object goes and use **Insert**. To change one, put the
cursor inside it and choose **Edit visually** (Ctrl+Alt+V). Each builder shows the
LaTeX it will write and adds missing packages when you apply.

- **Table**: cells, merge, borders, alignment; import CSV, TSV or XLSX, or paste
  from a spreadsheet.
- **Equation**: type visually or in LaTeX; symbol palette and your own snippets.
- **Figure**: images (PNG, JPEG, PDF; convert SVG first), sub-figures, crop, width,
  caption.
- **Plot**: line, scatter, bar or histogram from a CSV or TSV file of the project
  (PGFPlots).
- **Diagram**: shapes and connectors (TikZ).

![Editing a table](images/table.png)

![Plot builder](images/plot.png)

Plots and diagrams can be exported to `exports/` as SVG, PNG or PDF. SVG and PNG
are copies of the preview; PDF is compiled with your TeX.

## Move and resize figures in the PDF

**Experimental.** Check the source and the PDF after each change. Not tried with
journal classes.

1. Compile the document.
2. Choose **Layout edit** in the PDF pane. The figures it finds get an outline.
3. Select a figure. Its label, placement and width are shown below.

![Layout edit: a selected figure with its resize handle](images/figure.png)

- **Size**: drag the corner handle, or use the arrow keys on it and press Enter
  (Escape cancels). Or type a width and choose **Apply**; **Original size**, **−**
  and **+** are there too.
- **Move**: drag the figure to another place in the text, or use **Move up**,
  **Move down**, or choose a **Destination** and **Move there**. Figures move
  within one file only.
- **Two columns**: **Across both columns (figure\*)**.
- **Sub-figures**: change widths, captions and labels of the parts, and swap them.

LaTeX decides where a figure ends up. Use **Undo** if you do not like the result,
or **Revert the change** if it no longer compiles. A figure that cannot be edited,
for example one made by a macro, says **Unsupported**: edit it in the source.
After changing the source, compile again. Untrusted projects and Tectonic may not
offer this.

## References

In **Bibliography** you can:

- add a **New reference** or **Import references** (BibTeX text, file, DOI);
- select an entry to **Cite**, edit, rename its key everywhere, or delete it.

A DOI is sent to doi.org / Crossref only when you ask.

**Symbols and nomenclature** keeps symbols and abbreviations and writes them into
the document.

### Loading the bibliography in your document

A `.bib` file appears in the PDF only if the document loads it. The **Article**
template already does. Otherwise use one of these.

```latex
% natbib or plain BibTeX
\bibliographystyle{plain}
\bibliography{references}

% biblatex
\usepackage{biblatex}      % preamble
\addbibresource{references.bib}
\printbibliography         % where the list goes
```

biblatex uses Biber, which may need the project's [trust](#trust) to compile.

## Citing from Zotero

Search and cite, as with Zotero in Word. **Not yet tried with a real Zotero**, only
with a stand-in.

### Setup

1. Install Zotero 7 or later and **keep it running**.
2. In Zotero's **Settings, Advanced**, turn on **Allow other applications on this
   computer to communicate with Zotero**.
3. Under **Bibliography** in Litcius TeX, the **Zotero** section says "Zotero is
   connected." **Check again** looks once more.

Better BibTeX's citation keys are used if it is installed. It is not required.

### Cite

1. In Source or Visual mode put the cursor where the citation goes.
2. Press **Ctrl+Alt+C** (macOS: Cmd+Alt+C), or run **Cite from Zotero**.
3. Type a title, author or year, move with the arrows, press **Enter**.
4. For several, choose each with **Shift+Enter**, then press Enter.

![Cite from Zotero](images/zotero.png)

- The command follows what the document already uses (`\citep`, `\autocite`, ...).
  With the cursor inside a citation, the keys are added to it.
- Missing entries are appended to your `.bib` file; what was there stays as it was.
  With no `.bib`, `references.bib` is created:
  [load it](#loading-the-bibliography-in-your-document) in your document.
- An entry with the same DOI is cited instead of added again.
- One undo takes back **only the citation**. Undo in the `.bib` file to remove the
  entry.
- BibTeX ignores the `litcius-zotero` field of added entries. Keep it, or the entry
  cannot be updated.
- A Korean title may not compile in an English template; try
  `\usepackage{kotex}`.

### Update

After you change a record in Zotero, choose **Update from Zotero** under
**Bibliography**. It shows the entry as it is and as Zotero has it. Tick what to
replace and choose **Replace chosen entries**. An entry you edited yourself is
marked "you edited this entry" and is not ticked. An entry Zotero no longer has is
kept.

### Messages and what to do

| Message | What to do |
| --- | --- |
| Zotero is not running. | Start Zotero, then **Try again** or **Check again**. |
| Zotero does not allow access. | Turn on the setting in step 2 above. |
| This Zotero has no local API. | Update to Zotero 7 or later. |
| Zotero could not be read. | Restart Zotero. Put the rest of the message in a [report](#troubleshooting). |
| Better BibTeX is not installed, so its citation keys are not used. | Nothing is wrong. Install it if you want its keys. |
| No item matches. | Try other words. Notes and attachments are not searched. |
| Nothing was cited / Item ... was not added | The reason follows. Fix that field in Zotero. |
| Zotero no longer has item ... | It was deleted or moved. Search again. |

EndNote is not supported. Page numbers and the citation style are set in LaTeX.

## Using results from Data Analysis

[Data Analysis](data-analysis.md) is a separate application that makes numbers,
tables and figures from measurement data and records how. This continues its
water-cooling experiment: the workspace holds the data and published results, and
your manuscript is in its folder `manuscript`.

### Insert a result

1. Open `manuscript` with **Open folder** and choose the **Research artifacts** tab.
2. The workspace is one folder up: choose **Review access…** and allow it. Nothing
   there is read before that.
3. **Insert** on `cooling-s-fit-macros` asks which value (choose `\coolingRate`);
   **Insert** on `cooling-curve` writes a figure environment.

The files are copied into `manuscript/linked/` and updated before a build. A result
whose file was edited by hand shows as *Conflicting*.

### Where a number or figure comes from

Put the cursor on the line that includes the figure and press **Ctrl+Alt+P**
(macOS: Cmd+Alt+P), or use **Show provenance** on a Visual block or in the PDF's
context menu. It shows the data, processing and software, and whether each input
is unchanged. What was not recorded says *not recorded*.

### Link a sentence to its evidence

You say which sentences depend on a result. Put the cursor in the paragraph (or
select part of it), press **Ctrl+Alt+K**, tick the result and value, and choose
**Link**. Two comment lines, `%litcius:begin:…` and `%litcius:end:…`, are added;
they do not print.

### When the data change

Import the new version and choose **Regenerate all** in Data Analysis. In Litcius
TeX, **Impact and claims** lists what changed and the passages marked *Review
required*. Read, correct if needed, choose **Mark as reviewed**, and compile.
Reviewing records that you looked; it does not check the sentence.

Visual mode hides the markers. A change that would separate a comment from its
words is refused: use **Edit source**. If you delete a marker, the claim asks you
to restore it. Undoing a new link removes the markers but not the record; remove it
with **Remove the leftover record**.

## Preparing a submission

For a project with a Data Analysis workspace. The buttons are in **Research
artifacts** and in the command palette (Ctrl+Shift+P).

### Check before submitting

**Check before submitting…** lists errors, warnings and information, such as
out-of-date results, broken references, unresolved citations and claims to review,
and takes you to the place. It compiles nothing, checks units only for being
present and cannot judge the science. **No error does not mean the work is
right.**

![Check before submitting](images/check.png)

### Supporting Information

**Supporting Information…** writes `supplementary/si.tex` from what the workspace
records. Choose sections, order and results, look with **Preview**, then
**Generate**. What is not recorded is listed, never filled in. Your own text after
a section is kept. A section you edited stays unless you choose to replace it.
**Compile it** shows its PDF without changing your main document. A project opened
in a subfolder of the workspace cannot compile it.

Limits: data listings, spectra, simulation results and scripts are not covered, and
it does not update itself.

### Publication snapshots and comparing

In **Publication snapshots…**, type a name and choose **Make snapshot** to record
manuscript, data and results, for example at submission. **Verify** compares the
files with the record. **Restore into a new folder** writes a copy; your workspace
is not changed.

Open a snapshot and choose **Show differences**, against the workspace now or
another snapshot. It lists changed data, processing, values, files, claims and
software, with the recorded cause.

Limits: unsaved text is not included. Data kept by hash only, and very large files,
are not in the snapshot, so reproducing needs the originals. Verification is not
proof against tampering. Figures are not compared by sight, table rows by position,
and a comparison does not say whether a result is right.

## GitHub: save, sync, conflicts

Optional. **Signing in to and saving to the real GitHub has not been verified.**

1. In **Settings** choose **Sign in with GitHub** and enter the code on GitHub's
   page, or use a personal access token with the `repo` scope.
2. Create a private repository with a new project, or use **Connect to GitHub** for
   an existing one.

Every save is committed. Manual saves (Ctrl+S) are uploaded at once; automatic
saves are grouped (20 seconds of quiet, at most 2 minutes). Offline, commits wait.
The status bar shows the state, **GitHub history** earlier versions.

If the same lines changed here and on GitHub, sync pauses and nothing is
overwritten. Select **Sync conflict** in the status bar, **Resolve conflicts…**,
choose for each file **Keep this computer’s version**, **Keep GitHub’s version** or
**Edit a combined version**, then **Resolve and upload**.

![Resolving a sync conflict](images/conflict.png)

GitHub is a second copy. Keep your own too.

## Recovery

- After a crash, reopening the project shows unsaved text next to the file on disk:
  **Restore recovered text** or **Discard recovered text**.
- If another program changes a file you are editing: **Take the disk version**,
  **Keep my version** or **Save the edited version**.
- The **Snapshots** tab makes local copies of the whole project. Restoring first
  saves the current state. These are not publication snapshots.

## Trust

A project you did not write can contain commands that act on your computer.
Projects are not trusted at first: shell escape, `.latexmkrc`, extra compiler
arguments, LuaLaTeX and Tectonic are not available. Only if you trust its authors,
choose **Trust this project** in **Build settings**; **Revoke trust** undoes it.

On Windows, with MiKTeX and with TeX Live 2026 or later, TeX cannot stop a document
from reading files outside its folder: a trusted document can read other files on
this computer while compiling. A Biber (biblatex) bibliography can also run code,
so a trusted document that uses it can run any program. In these cases an
untrusted project is not compiled; you are told why and asked.

Projects you created in Litcius on this computer need no trust while Litcius wrote
every file in them. Adding or importing files, syncing changes from another
computer, editing in another program or linking research files ends this.

Trust is not a sandbox. See [SECURITY.md](../../SECURITY.md).

## Shortcuts

On macOS use Cmd for Ctrl. Change them with the **Keyboard shortcuts** command.

| Action | Shortcut |
| --- | --- |
| Show all commands | Ctrl+Shift+P |
| Open file by name | Ctrl+P |
| Save / Save all | Ctrl+S / Ctrl+Alt+S |
| New file / Close tab / Reopen closed tab | Ctrl+Alt+N / Ctrl+W / Ctrl+Shift+T |
| Next / previous tab | Ctrl+PageDown / Ctrl+PageUp |
| Compile | Ctrl+Enter |
| Show cursor position in PDF | Ctrl+Alt+J |
| Go to definition / Find references | F12 / Shift+F12 |
| Bold / Italic / Wrap in math | Ctrl+B / Ctrl+I / Ctrl+Shift+M |
| Toggle comment / Format document | Ctrl+/ / Shift+Alt+F |
| Insert table / equation / figure | Ctrl+Alt+T / Ctrl+Alt+E / Ctrl+Alt+F |
| Edit visually | Ctrl+Alt+V |
| Cite from Zotero | Ctrl+Alt+C |
| Link to evidence / Provenance at cursor | Ctrl+Alt+K / Ctrl+Alt+P |
| Outline / Search in project | Ctrl+Shift+O / Ctrl+Shift+F |
| Visual mode / Writing mode | Ctrl+Alt+Shift+V / Ctrl+Alt+Z |
| Sidebar / Bottom panel | Ctrl+Shift+B / Ctrl+J |
| Settings | Ctrl+, |

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| The start screen says TeX is missing. | Install TeX, **Check again**; if needed restart. |
| Compiling fails on Windows (latexmk). | Install Perl (Strawberry Perl). |
| The build fails. | Fix the first error in **Problems**. Try **Clean build files** and compile again. |
| Korean text is missing or errors. | Add `\usepackage{kotex}` and install kotex. |
| `[?]` in the PDF. | Check that the `.bib` is loaded and the key is right with **References and problems check**. |
| Compiling needs your trust. | Read [Trust](#trust); allow only for authors you trust. |
| Layout edit finds no figure. | Compile again. See [its limits](#move-and-resize-figures-in-the-pdf). |
| Only a `.zip` file appears, and nothing opens. | Right-click it in **Files** and choose **Unpack here**. |
| GitHub sign-in needed. | Sign in again in **Settings**. |
| A file changed on disk. | See [Recovery](#recovery). |

Still stuck? Choose **Report a problem** on the start screen or in the command
palette. Say what you did, expected and saw. **Nothing is sent.** Read it, remove
what you do not want to share (file names can remain), then copy or save it and
send it yourself.

## Known limits

**Not yet tried for real**

- A real Zotero.
- Signing in to and saving to the real GitHub.
- Running the Windows installers (0.2.0 was built on Linux).
- The system keyring on Windows and macOS.
- The new features of 0.2.0 were tested on Linux only.

**Limits**

- No macOS installer in 0.2.0.
- Layout edit is experimental and untried with journal classes (IEEEtran,
  elsarticle and others).
- Visual mode leaves what it cannot change safely as source.
- No EndNote.
- Updates need a signed release; see [Updating](install.md#updating).
