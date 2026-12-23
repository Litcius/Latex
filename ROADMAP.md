# Roadmap

Long-term scope: [master specification](docs/specification/master-specification.md).
Current gaps: [gap analysis](docs/specification/gap-analysis.md).
A milestone is complete only when its acceptance criteria have passing tests or a recorded manual run.
Production deployment, websites, CI/CD and release automation are outside the specification's scope.

| Milestone | Scope | Status (2026-12-22) |
| --- | --- | --- |
| M0 | Review, architecture, workspace schemas, artifact identities, test infrastructure | In progress: review done; schemas and identities being written |
| M1 | TeX foundation: projects, source editor, compile, PDF, diagnostics, ZIP import, recovery, SyncTeX | Scenarios pass on Linux. Open: **two Windows test failures, one a file-containment hole**, Git import, real GitHub |
| M2 | Visual editing: table, equation, figure builders, lossless parser, blocks, sync | Done on Linux. Open: large-document speed, cell borders, custom environments |
| M3 | Workspace Protocol, artifact panel, linked figures, tables, values, watching, basic provenance | Protocol being written; nothing in the app yet |
| M4 | Data Analysis app: imports, viewer, datasets, Python worker, processing | Not started |
| M5 | Statistics, regression, plot builder, results, artifacts, numerical validation | Not started (a PGFPlots plot builder exists in TeX) |
| M6 | Dependency engine, regeneration, reverse provenance, cross-app navigation | Not started |
| M7 | Impact analysis, claim linking, review | Not started |
| M8 | Supporting Information | Backend done (`crates/si`); Litcius TeX screen not started. Not yet covered: data listings, spectra, simulation and convergence results, research scripts |
| M9 | Publication snapshots, research diff, audit trail, reproducibility, validation | Not started (local snapshots and reference checks exist) |
| M10 | Advanced statistics and signals, sweeps, uncertainty, diagrams, references (AI left out for now by the owner) | Diagram builder, nomenclature and reference management exist; rest not started |

PDF layout editor ([specification](docs/specification/pdf-layout-editor.md), [design](docs/architecture/layout-editor.md)):

| Milestone | Scope | Status (2026-12-23) |
| --- | --- | --- |
| L0 | Source-to-PDF mapping, figure outlines and inspector, View and Layout Edit modes | Figures done on Linux (TeX Live 2023). Open: tables, equations and subfigure boxes; Windows, macOS, TeX Live 2026; IEEEtran, elsarticle, REVTeX |
| L1 | Resizing, placement options, alignment, source edits, undo and redo | Figures done on Linux (TeX Live 2023). Open: subfigure boxes (L3), cropping and rotation |
| L2 | Anchored drag and drop between blocks, compilation feedback | Figures done within one file on Linux (TeX Live 2023). Open: moves between files |
| L3 | Two-column and full-width figures, subfigure editing, guides, conflict detection | Not started |
| L4 | Tables, equations, captions, text blocks | Not started |
| L5 | Opt-in absolute positioning | Not started |
| L6 | Research artifacts, Supporting Information, snapshots, performance, regression | Not started |
| M11 | Cross-platform, performance, accessibility, security, offline, scale, sync tests, user docs | Partial: CI on three systems, unsigned installers; accessibility and Korean UI in progress |

The end-to-end demonstration (specification section 34) grows with M3-M9 and must pass as a whole at the end of M9.

## Old numbering

| Old | Was | Now |
| --- | --- | --- |
| M0 | Architecture, scaffold, CI | M0 (extended with workspace schemas) |
| M1 | Offline IDE | M1 |
| M2 | Table, equation, figure builders | M2 |
| M3 | GitHub sync | M1; real-service and conflict testing in M11 |
| M3b | Google Drive, OneDrive | Deferred by the owner, unscheduled |
| M4 | Visual mode | M2 |
| M5 | Bibliography, symbols, plots, diagrams, checks | Done early: M1/M2; diagrams and references also listed in M10; checks feed M9 |
| M6 | Cross-platform, performance, accessibility, installers | M11 |
| M7 | Optional AI, extension permissions, research workflows | AI: left out for now. Research workflows: M3-M9. Extensions: specification section 32, unscheduled |

## Dependency order

```
M0 ─> M3 ─> M4 ─> M5 ─> M6 ─> M7 ─> M8 ─> M9
M1, M2 (exist) ─> M3          M5 ─> M10
M11 runs alongside every milestone
```

M3 is tested with synthetic artifact fixtures, so M4 may run in parallel once the protocol schemas
are stable. M8 needs artifacts and regeneration (M6); it can start before M7 is finished.

## Next three milestones

First: fix the Windows failures of CI run 50991784340 (see HANDOFF). Until then untrusted projects are not
safe to compile on Windows. Close the other M1 items in parallel: Git repository import, real GitHub test by the owner.

### M3 Workspace and artifact integration

- `crates/workspace` and `protocol/` define the workspace, artifact manifests and the value format;
  valid and invalid fixtures are checked by the Rust implementation. No dependency on other Litcius crates.
- Stale and missing artifacts are computed from content hashes; cycles are reported.
- Litcius TeX opens a fixture workspace and an ordinary LaTeX folder without changing either.
- The artifact panel lists artifacts and inserts a figure, a table (`\input`) and a value macro
  with paths correct for the compilation root.
- Macro names are validated, collisions reported, precision and scientific notation preserved.
- Replacing a fixture artifact on disk updates the panel; recompiling shows the new content.
- Selecting an inserted artifact shows its manifest and upstream files with their states.
- The resulting project compiles with plain latexmk outside Litcius.

### M4 Data Analysis foundation

- A second Tauri app in this repository builds and starts, reusing shared code, and works offline.
- It opens the same workspace as Litcius TeX.
- CSV, TSV and XLSX import with preview, delimiter and header detection, column types, missing
  values and units; raw files are never modified and are recorded with their hashes. Invalid input
  is refused with a reason.
- The Python worker speaks line-delimited JSON over stdio, has no network access in the application's
  design, can be cancelled, and a crash or missing runtime is reported without losing data.
- A processing pipeline (at least filter, sort, select, rename, derived column, missing values) is
  saved as configuration and gives the same output hash when run again.
- Processed datasets get manifests that name their inputs.

The remaining import formats (JSON, MAT, HDF5, Parquet, text) and operations may follow within M4
or M5 but must be done before the application is called complete.

### M5 Scientific analysis and visualization

- Descriptive statistics, linear, multiple, polynomial and weighted regression, with sample sizes,
  units, assumptions and diagnostics shown.
- Results match reference values (NIST datasets or published cases) within documented tolerances.
- A failed fit is reported and leaves the previous artifact in place.
- Plots regenerate from data plus configuration and export PDF, SVG, PNG and PGFPlots.
- Analyses write figure, table and value artifacts that pass schema validation and compile in a
  manuscript (section 34, steps 1-9).

## Needs the project owner

- Whether `protocol/` gets a more permissive license than GPL-3.0 ([decision](docs/design-decisions/README.md)).
- Test the Windows installer with a real GitHub account.
- Create `litcius/workspace` and `litcius/data-analysis` when the code should be split.
- Choose how the Python runtime is shipped ([comparison](docs/design-decisions/python-runtime.md)),
  including the accepted installer size. Needed during M4.
- Code-signing certificates for Windows and an Apple Developer account for macOS notarization (M11,
  earlier if the bundled Python is shipped to macOS users).
- Confirm that Google Drive and OneDrive stay deferred although the new specification lists them.
  Google Cloud and Microsoft Entra registrations are needed only if they resume.
