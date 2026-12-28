# Changelog

## 0.2.4-beta.1

### Added

- **QA mode** (Settings, off by default) writes what the app shows to a status file
  that an automated tester can read; see `docs/qa-interface.ko.md`.
- The main controls have element ids that do not depend on the language.

### Fixed

- The Supporting Information could be compiled while it was still being written,
  which stopped with "Results are being published".

## 0.2.3-beta.1

### Added

- Visual mode draws `\chemfig` and `\ce` inside a sentence, on the line of the text.

### Fixed

- Going back to the start screen with the Visual editor open left a blank window.
- A screen that cannot be drawn now says so, saves unsaved text and offers the way
  back to the start screen, instead of leaving the window blank.
- Visual mode showed `\maketitle` again under the title it draws; that command and
  others like `\newpage` no longer appear as code at the start of a paragraph.
- The rows of `align` and its relatives are table rows: a row cannot come apart,
  on screen or for a screen reader, and relations have the space TeX gives them.
- A compile that finishes after its project was closed no longer reports into the
  next one.

## 0.2.2-beta.1

### Fixed

- Windows: both applications of 0.2.1-beta.1 closed at once when started. The
  compiler had moved to Rust 1.101, whose thread-local storage the linker used
  here gets wrong. Windows is built with Rust 1.100.1 again, and a build with this
  fault, or whose programs do not start under Wine, now fails.

## 0.2.1-beta.1

Third prerelease, for private testing.

### Added

- Visual mode draws TikZ and pgfplots figures, tikz-cd diagrams, circuitikz
  and chemfig structures with your own TeX, after your document's preamble, and
  keeps the source folded under the picture. It can be turned off in Settings.
- Both applications check GitHub for a newer release (at start, at most once a
  day; can be turned off) and, when **Update now** is chosen, download it, check
  its signature, install it and restart. This needs the project's signing key,
  which is not set yet: until then they link to the download page.
- Importing or dropping a ZIP into an open project offers to unpack it, and a ZIP
  already in a project has **Unpack here**.
- Visual mode shows numbers for references and citations, `thebibliography` as a
  numbered list, `\textcolor` as editable coloured text and spacing commands as
  space. Clicking a reference goes to its target; a link asks before opening.
- A TeX folder can be chosen by hand, and the compiler log and errors copied.

### Fixed

- Visual mode gave an `align` with two rows a single number, and every equation
  after it was off. Rows are now numbered one by one.
- Visual mode: Enter or a shortcut pressed right after finishing a Korean
  syllable could drop it from the file.
- Visual mode: making the window taller showed no further blocks until scrolled.
- The styles of Visual mode lists no longer add bullets to other lists, such as
  Problems.
- A ZIP added through **Import files** could only be stored as it was, so its
  files could not be opened.
- **Import Overleaf ZIP** unpacks an archive that only holds another ZIP, reads
  Korean file names written by Windows tools, and accepts backslash separators.
- In Korean, files from outside the app could not be dropped on the file tree,
  and the Delete entry of its menu was in English.
- The hints under compile errors were in English in the Korean interface.
- The sync conflict dialog showed an untranslated "(decided)".
- Clearing a legend entry in the plot builder left an empty legend box. A series
  without an entry now stays out of the legend, and the others keep their own.
- Data Analysis in Korean: readiness findings, the reasons under a result that is
  not current, snapshot problems and several error messages were shown in English.
- Data Analysis: the fit's convergence message showed backticks.
- Data Analysis: in the figure designer, narrow windows cut off choices and the
  last column of the point counts.

## 0.2.0-beta.1

Second prerelease, for private testing. The new features were tested on Linux only.

### Added

- Move figures within a file by dragging in the PDF.
- Two-column documents: change a figure between one and two columns; edit subfigures.
- Supporting Information written from recorded facts, with what is missing listed.
- Publication snapshots, comparing them, and a check before submitting.
- Data Analysis: re-run a snapshot's analyses and compare the results.
- Data Analysis: tables over 2,000,000 cells after asking (up to 10,000,000);
  scatter plots can be drawn as density.
- Start screen says when TeX is missing; problem report you send yourself.
- Beta tester guide.
- Cite from Zotero (Ctrl+Alt+C) in Source and Visual mode, and update those entries
  after showing the differences. Not yet tried with a real Zotero.

### Changed

- License: GPL-3.0; templates MIT.
- CI runs on the organization's own Linux runner. The Windows installers of this
  version were built on Linux and have not been run on Windows; there are none for macOS.

### Fixed

- Visual mode keeps LaTeX comments and claim markers in place when formatting text.

## 0.1.0-beta.1 (2026-12-23, `72f4419`)

First prerelease, for private testing. Installers are unsigned.

- Litcius TeX: LaTeX projects, source and visual editing, table, equation, figure,
  plot and diagram builders, compile and PDF preview with SyncTeX, bibliography,
  snapshots and recovery, ZIP import and export, GitHub save and sync, figure
  resizing and options in the PDF.
- Litcius Data Analysis: import, pipelines, statistics, fits, tests, plots,
  publishing to a research workspace, regeneration, impact and claims.
