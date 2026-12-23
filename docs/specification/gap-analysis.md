# Gap analysis

The code compared with [master-specification.md](master-specification.md), sections 6-31, 35 and 36.
Assessed on 2026-12-23 at commit `13357e0`, from the code, test names and recorded CI runs. No suite
was run for this.

Status: **done** (code and a test), **untested** (implemented, no test found), **partial**,
**missing**, **deferred** (by the owner). "Done" rests on Linux unless said otherwise.

## 6-7. Workspace and core application

| Area | Status | Note |
| --- | --- | --- |
| Projects: create, open, Overleaf ZIP import, export, file operations, external changes | done | `e2e/projects.spec.ts`, `e2e/flows.spec.ts`, `crates/core/tests/files.rs` |
| Autosave, crash recovery, local snapshots | done | also `e2e-desktop/run.mjs` |
| Git repository import (clone) | missing | |
| Source editor: completion, navigation, diagnostics, formatting, search, shortcuts | done | user-defined snippets and a language server are missing |
| Visual editor and lossless parser | done | custom environments stay as source |
| Research workspace (`.litcius/workspace.json`, manifests) | done | `crates/workspace` |

## 8. Visual authoring

| Area | Status | Note |
| --- | --- | --- |
| Table, equation, figure builders; diagrams | done | `e2e/builders.spec.ts`, `e2e/drawings.spec.ts`; vertical rules run the full table height |
| Layout editing in the PDF (figures: inspect, resize, move within a file) | done | [design](../architecture/layout-editor.md) lists its limits; tables, equations, subfigure boxes, two columns missing |

## 9-10. Compilation, preview, scientific writing

| Area | Status | Note |
| --- | --- | --- |
| pdfLaTeX, XeLaTeX, latexmk, BibTeX, Biber, cancel, diagnostics | done | `crates/core/tests/tex.rs`; TeX Live 2026 on Windows passed at `6ee06bb`, one test failed at `72f4419` |
| MiKTeX | partial | only the trust rule is tested (`miktex.rs`) |
| Tectonic | untested | |
| PDF view: search, links, SyncTeX | done | zoom, outline and scroll position untested; annotations missing |
| Bibliography, DOI, symbols, units, templates, reference checks | done | DOI against a mock; no journal templates |
| Glossaries (`\gls`) | missing | own abbreviation list only |

## 11-15. Data Analysis

| Area | Status | Note |
| --- | --- | --- |
| Application: explorer, grid, import wizard, pipeline, analysis, results, figure designer, log | done | `apps/data-analysis/e2e/` |
| Import CSV, TSV, text, XLSX, JSON; units, hashes, versions | done | `worker/tests/test_import.py` |
| Import MAT, HDF5, Parquet | missing | |
| Processing pipeline (13 operations), saved and reproducible | done | `test_pipeline.py` |
| Descriptive statistics, correlation, regression, curve fits, hypothesis tests | done | `test_fit.py`, `test_hypothesis.py`, NIST cases |
| Numerical and engineering analysis, parameter sweeps (14.4-14.5) | missing | |
| Plots including box, heatmap, contour; PDF, SVG, PNG, PGFPlots | done | `test_plot.py` |

## 16-22. Artifacts, dependencies, impact, Supporting Information

| Area | Status | Note |
| --- | --- | --- |
| Artifact manifests, hashes, validation, atomic publication | done | `crates/workspace/tests/` |
| Stale and missing detection, cycles, regeneration | done | `crates/analysis/tests/publications.rs` |
| Artifacts panel: insert figures, tables, values; provenance | done | `e2e/research.spec.ts` |
| Impact report, linked claims, review | done | `crates/impact`, `e2e/claims.spec.ts`, `e2e/two-apps.spec.ts` |
| Automatic regeneration, dependency graph view | missing | |
| Cross-application navigation | missing | the applications share files only |
| Supporting Information | partial | `crates/si` and its test; no screen; listed gaps in [design](../architecture/supporting-information.md) |

## 23-27. Snapshots, diff, reproducibility, audit, validation

| Area | Status | Note |
| --- | --- | --- |
| Publication snapshots, research diff, reproducibility verification | missing | local snapshots are editable copies |
| Audit record | partial | claim events only |
| Reference, citation, label and file checks | done | artifact, unit and snapshot readiness report missing |

## 28-31. Communication, synchronization, AI, security

| Area | Status | Note |
| --- | --- | --- |
| File watching, safe concurrent metadata writes by two applications | done | `crates/workspace/tests/concurrency.rs` |
| GitHub: sign-in, repository, save and sync, conflicts, history | done against a mock | real GitHub never tried; no clone or branches |
| Keyring | done on Linux | Windows and macOS untried |
| Google Drive, OneDrive; optional AI | deferred | |
| Untrusted projects, path and archive safety | done | where TeX cannot confine reads, including Windows, a project must be trusted ([SECURITY.md](../../SECURITY.md)) |
| OS sandbox, memory and CPU limits | missing | |

## 35-36. Testing and acceptance

Unit, integration, end-to-end, LaTeX round-trip, sync conflict, recovery and security tests exist.

| Criteria | Status |
| --- | --- |
| 1-8, 10-13, 17-18 | done on Linux |
| 9 (failed regeneration keeps previous results) | done (`crates/workspace/tests/publish.rs`) |
| 14-16 (publication snapshots, reproducibility) | missing |
| 19 (offline recovery and sync conflicts) | done against a mock |
| 20 (demonstration, section 34) | partial: data file to manuscript claim across both applications; no snapshot |

## Next by user value

1. Supporting Information screen.
2. Publication snapshots and reproducibility.
3. Git repository import.
4. Glossaries.
5. Signing, and trying the installers on macOS.
