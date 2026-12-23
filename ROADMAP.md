# Roadmap

Long-term scope: [master specification](docs/specification/master-specification.md).
Current gaps: [gap analysis](docs/specification/gap-analysis.md).
A milestone is complete only when its acceptance criteria have passing tests or a recorded manual run.
Production deployment, websites, CI/CD and release automation are outside the specification's scope.

| Milestone | Scope | Status (2026-12-23) |
| --- | --- | --- |
| M0 | Review, architecture, workspace schemas, artifact identities, test infrastructure | Done: review, workspace schemas and artifact identities (`protocol/`, `crates/workspace`), test infrastructure |
| M1 | TeX foundation: projects, source editor, compile, PDF, diagnostics, ZIP import, recovery, SyncTeX | Implemented; scenarios pass on Linux, core tests passed with TeX Live 2026 on Windows at `6ee06bb`. Open: Git repository import, real GitHub |
| M2 | Visual editing: table, equation, figure builders, lossless parser, blocks, sync | Implemented and tested on Linux. Open: cell borders, custom environments |
| M3 | Workspace Protocol, artifact panel, linked figures, tables, values, watching, basic provenance | Implemented and tested on Linux with fixtures and with artifacts made by Data Analysis. Open: trying it on Windows and macOS by hand |
| M4 | Data Analysis app: imports, viewer, datasets, Python worker, processing | Implemented and tested: CSV, TSV, text, XLSX and JSON import, pipelines, worker. Open: MAT, HDF5, Parquet |
| M5 | Statistics, regression, plot builder, results, artifacts, numerical validation | Implemented and tested: descriptive statistics, correlation, regression, curve fits, hypothesis tests, plots. NIST reference tests. Open: numerical and engineering analysis, parameter sweeps |
| M6 | Dependency engine, regeneration, reverse provenance, cross-app navigation | Implemented and tested: stale detection, regeneration, provenance in the artifacts panel. Open: moving between the two applications (they share files only) |
| M7 | Impact analysis, claim linking, review | Implemented and tested: linked claims, impact view and review in both applications |
| M8 | Supporting Information | Backend done (`crates/si`); Litcius TeX screen not started. Not yet covered: data listings, spectra, simulation and convergence results, research scripts |
| M9 | Publication snapshots, research diff, audit trail, reproducibility, validation | Backend done: snapshots, research diff, readiness report (`crates/publish`), reproducibility check (Data Analysis). Screens not finished; reproduction does not compile the manuscript or recreate environments |
| M10 | Advanced statistics and signals, sweeps, uncertainty, diagrams, references (AI left out for now by the owner) | Diagram builder, nomenclature and reference management exist; rest not started |

PDF layout editor ([specification](docs/specification/pdf-layout-editor.md), [design](docs/architecture/layout-editor.md)):

| Milestone | Scope | Status (2026-12-23) |
| --- | --- | --- |
| L0 | Source-to-PDF mapping, figure outlines and inspector, View and Layout Edit modes | Figures done on Linux (TeX Live 2023). Open: tables, equations and subfigure boxes; Windows, macOS, TeX Live 2026; IEEEtran, elsarticle, REVTeX |
| L1 | Resizing, placement options, alignment, source edits, undo and redo | Figures done on Linux (TeX Live 2023). Open: cropping and rotation |
| L2 | Anchored drag and drop between blocks, compilation feedback | Figures done within one file on Linux (TeX Live 2023). Open: moves between files |
| L3 | Two-column and full-width figures, subfigure editing, guides, conflict detection | Done on Linux (TeX Live 2023, `article` class). Open: dragging parts; journal classes untested |
| L4 | Tables, equations, captions, text blocks | Not started |
| L5 | Opt-in absolute positioning | Not started |
| L6 | Research artifacts, Supporting Information, snapshots, performance, regression | Not started |
| M11 | Cross-platform, performance, accessibility, security, offline, scale, sync tests, user docs | Partial: Linux CI on the organization's runner (not yet run there), unsigned installers, axe checks and Korean interface. Open: signing, macOS installers never opened by a person |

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

## Next

1. Get the first CI run on the organization's runner to pass.
2. Attach the installers to prerelease `v0.1.0-beta.1` and collect what testers report.
3. M8: the Supporting Information screen in Litcius TeX. Then M9 (publication snapshots,
   research diff, audit trail, reproducibility).

## Needs the project owner

- Whether `protocol/` gets a more permissive license than GPL-3.0 ([decision](docs/design-decisions/README.md)).
- Try GitHub sign-in and sync with a real account.
- Windows and macOS self-hosted runners, if wanted ([runners](docs/development/runners.md)).
- Create `litcius/workspace` and `litcius/data-analysis` when the code should be split.
- Code-signing certificates for Windows and an Apple Developer account for macOS notarization.
- Confirm that Google Drive and OneDrive stay deferred although the specification lists them.
