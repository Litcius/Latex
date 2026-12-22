# Gap analysis

The code compared with [master-specification.md](master-specification.md), sections 6-31, 35 and 36.
Assessed on 2026-12-22 at commit `07a557b`, by reading code and tests. No suite was run for this.
Uncommitted work was in progress in the same tree and is not counted as done.

**Open failure:** CI run 50991784340 on Windows with TeX Live: the 14 tests in `core/tests/tex.rs` pass,
but 2 of 3 in `core/tests/unicode.rs` fail. In one, an untrusted standalone build read a file outside
its folder by absolute path and printed it into the PDF. In the other, a build of a project with Korean
names and spaces did not succeed (latexmk code page handling appears in its log; cause not established).

Status: **done** (code and a test), **untested** (implemented, no test found), **partial**,
**missing**, **deferred** (by the owner). A "done" resting on a mock or on Linux only says so.

Short paths: `core/` = `crates/core/`, `gh/` = `crates/github/src/`, `model/` =
`packages/latex-model/`, `ft/` = `tests/frontend/`, `ui/` = `src/features/`. `e2e/x:N` is the test at line N.

## 6. Research workspace

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Configurable workspace structure, `.litcius/workspace.json`, `dependencies.json` | missing | Protocol crate being written |
| Native filesystem as primary storage | done | `core/src/fsops.rs`; `core/tests/files.rs` `file_operations` |
| Existing directory structures | done | `core/src/rootdoc.rs` `detects_roots_and_magic`; `e2e/projects.spec.ts:5` |
| Portable relative paths | done for projects | `core/src/paths.rs` `rejects_escapes_and_windows_forms` |
| Versioned metadata schemas | partial | `.litcius/project.json` is tolerant (`core/src/config.rs` `tolerant_and_preserving`), not a versioned schema |
| Raw vs generated data, temporary vs authoritative | partial | Build output is separated (`core/src/outputs.rs`); no data layer |
| External file changes | done | `core/src/watch.rs`; `files.rs` `watcher_reports_changes_but_not_build_output`; `e2e/editing.spec.ts:73` |
| Protect credentials and sensitive settings | done | `gh/token.rs`; `gh/tests/security.rs` `smart_http_authenticates_and_leaks_nothing` |
| No proprietary database needed | done | Plain files only; `e2e/flows.spec.ts:48` |

## 7. Core application

### 7.1 Project management

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Create and open local projects | done | `core/src/lib.rs`; `e2e/editing.spec.ts:7` |
| Import existing LaTeX directory | done | `projectOpen`; `core/src/rootdoc.rs` test |
| Overleaf ZIP import | done | `core/src/zipio.rs`; `e2e/projects.spec.ts:5`; `files.rs` `zip_import_is_safe` |
| Standard project export | done | `e2e/flows.spec.ts:48` |
| Git repository import (clone) | missing | No clone operation in `gh/dispatch.rs` |
| Multiple root documents | untested | "Set as root document" (`ui/explorer/FileTree.tsx`), build settings; only root detection is tested |
| File and folder management | done | `files.rs` `file_operations`; `e2e/flows.spec.ts:6`, `e2e/projects.spec.ts:52` |
| External modification detection | done | see section 6 |
| Automatic saving | done | `ft/documents.test.ts`; `e2e/editing.spec.ts:26` |
| Crash recovery | done | `e2e/projects.spec.ts:30`; `files.rs` `recovery_survives_a_restart`; `e2e-desktop/run.mjs` (SIGKILL) |
| Local document snapshots | done | `core/src/snapshot.rs`; `files.rs` `snapshots_restore_and_keep_the_previous_state`; `e2e/projects.spec.ts:70` |

### 7.2 Source editor

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Syntax highlighting | untested | `src/monaco/language.ts` |
| Context-aware autocomplete | done | `ui/editor/latex/completion.ts`; `e2e/projects.spec.ts:52` (labels, citations) |
| Package and command suggestions | untested | same file, `data.ts` |
| Bracket matching, multiple cursors | untested | Monaco built-ins |
| Code folding | done | `ft/editor.test.ts` "folds environments and sections" |
| Project search and replace | done | `ui/search/`; `ft/lib.test.ts`; `e2e/projects.spec.ts:70` |
| Snippets | partial | Five fixed snippets in `completion.ts`, untested; users cannot add text snippets |
| Command documentation | untested | hover in `ui/editor/latex/navigation.ts` |
| Jump to definition, label and reference navigation | done | `e2e/intelligence.spec.ts:3` |
| Diagnostics | done | `core/src/logparse.rs` tests; `model/src/checks.ts`, `model/test/model.test.ts`; `e2e/editing.spec.ts:35` |
| Formatting | done | `model/src/format.ts`; `e2e/intelligence.spec.ts:3` |
| Undo and redo | done | `e2e/visual.spec.ts:138`, `e2e/builders.spec.ts:316` |
| Configurable shortcuts | done | `src/commands/`, `ui/settings/`; `e2e/intelligence.spec.ts:28` |
| Evaluate LaTeX language servers | missing | No evaluation recorded |

### 7.3 Hybrid visual editor

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Sections, paragraphs, lists | done | `ui/visual/`; `model/test/visual.test.ts`; `e2e/visual.spec.ts:84,138` |
| Mathematics, tables, figures, captions | done | `e2e/visual.spec.ts:261,357` |
| Citations (as inline atoms) | done | `model/test/visual.test.ts` "keeps unknown commands, math, references and footnotes as atoms" |
| Code listings | partial | Read-only block, edited as source (`ui/visual/Blocks.tsx`); classification tested in `model.test.ts` |
| Custom environments | partial | Theorem-like and prose environments only; others are raw blocks |
| Block insertion, duplication | done | `e2e/visual.spec.ts:138,331` |
| Drag-and-drop reordering | done | `e2e/visual.spec.ts:114` |
| Inline editing | done | `e2e/visual.spec.ts:84`, IME at `:184`, `:316` |
| Collapsible sections | untested | `ui/visual/VisualEditor.tsx` |
| Property inspectors | done | `ui/visual/Inspector.tsx`; `e2e/visual.spec.ts:357` |
| Switch a block to source | done | `e2e/visual.spec.ts:240` |
| Source, Visual and Split modes | done | `e2e/visual.spec.ts:240,283` |
| Semantics preserved; no arbitrary float placement | done | Localized edits; only LaTeX placement options are offered |

### 7.4 Lossless parsing

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Source ranges, comments, macros, unknown environments, formatting | done | `model/src/parser.ts`; `parser.test.ts` "is lossless for %j"; `fuzz.test.ts` |
| Localized modifications | done | `fuzz.test.ts` "keeps unrelated bytes through block operations"; `visual.test.ts` |
| Incremental parsing | done | `parser.test.ts` "reparses incrementally with the same result" |
| Source and visual synchronization | done | `e2e/visual.spec.ts:138,225,283` |
| Raw blocks, nothing discarded | done | `e2e/visual.spec.ts:240` |
| Round-trip regression tests | done | `model/test/` |

## 8. Visual authoring tools

### 8.1 Table builder

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Insert rows and columns, merge and split | done | `model/test/table.test.ts`; `e2e/builders.spec.ts:89` |
| Drag reordering | done | `e2e/builders.spec.ts:438` |
| Alignment | done | `model/test/builders.test.ts` "adds and removes right alignment" |
| Column widths | done | `builders.test.ts`, `e2e/builders.spec.ts:155` |
| Independent cell borders | partial | Horizontal rules per range; vertical rules run the full table height |
| Background colors (cell, row) | done | `table.test.ts` "changes attributes"; `e2e/builders.spec.ts:89` |
| Multiline cells, math | done | `model/src/table.ts` (`makecell`); `builders.test.ts` |
| Captions, labels, multipage | done | `e2e/builders.spec.ts:155` |
| Import CSV, XLSX, clipboard HTML | done | `e2e/builders.spec.ts:197` |
| Import TSV | done (parser) | `table.test.ts` "parses delimited text" |
| Import existing LaTeX tables | done | `e2e/builders.spec.ts:89`; refusal at `:182` |
| tabularx, booktabs, longtable, multirow, siunitx | done | `e2e/builders.spec.ts:89,155` |

### 8.2 Equation builder

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Structures, matrices, cases, Greek letters | done | `ui/equation/palettes.ts`, MathLive; `e2e/builders.spec.ts:241` |
| Aligned groups, numbering, labels | done | `model/test/floats.test.ts` |
| Visual and direct LaTeX editing | done | `e2e/builders.spec.ts:241` |
| Reusable equations and templates | partial test | `ui/equation/library.ts`; `ft/builders.test.ts` covers loading the project library only |

### 8.3 Figure designer

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Image import, resize, aspect ratio | done | `ui/figure/`; `e2e/builders.spec.ts:391` |
| Non-destructive crop | done | `ft/trim.test.ts`; `e2e/builders.spec.ts:316,391` |
| Subfigures, captions, labels | done | `e2e/builders.spec.ts:316`; `model/test/tex.test.ts` |
| Spacing, float placement | done | `floats.test.ts`; `e2e/visual.spec.ts:357` |
| Portable LaTeX | done | `model/test/tex.test.ts` |

SVG cannot be included by pdfLaTeX; the designer says so (`e2e/builders.spec.ts:356`).

### 8.4 Diagram builder

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Nodes, arrows, flowcharts, axes, math labels | done | `ui/diagram/`; `e2e/drawings.spec.ts:93`; `ft/drawings.test.ts` |
| Scientific diagrams | partial | Basic shapes and connectors only |
| TikZ export; unsupported TikZ stays editable | done | `e2e/drawings.spec.ts:93` |

## 9. Compilation and PDF preview

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| pdfLaTeX, XeLaTeX, LuaLaTeX, latexmk | partial | Linux done (`core/tests/tex.rs`). Windows: `tex.rs` passes; Korean-path build fails in CI |
| Tectonic | untested | `core/src/build.rs`; no test compiles with it |
| BibTeX, Biber | done | `tex.rs` `manual_passes_resolve_bibliographies_and_indexes` |
| Compiler detection | done | `core/src/toolchain.rs`; `tex.rs` `toolchain_is_detected` |
| Per-project compiler selection | done | `tex.rs` `xelatex_via_magic_comment_and_custom_build_dir`; `ui/build/BuildConfigDialog.tsx` |
| Manual, automatic, cancel | done | `e2e/flows.spec.ts:22,34`; `tex.rs` `timeout_and_cancel_kill_the_whole_process_tree` |
| Build caching | partial | Auxiliary files and latexmk's database are kept; no test of an incremental build |
| Structured logs, errors, source links | done | `logparse.rs` tests; `e2e/editing.spec.ts:35` |
| Configurable output directory | done | `tex.rs` (custom build dir, refuses user files) |
| Continuous scroll, fit, zoom, page navigation, outline | untested | `ui/pdf/PdfView.tsx` |
| PDF text search | done | `e2e/intelligence.spec.ts:28` |
| Internal hyperlinks | untested | `PdfView.tsx`; only external links are tested (`e2e/flows.spec.ts:74`) |
| SyncTeX | done | `e2e/editing.spec.ts:55`; `tex.rs`, `core/tests/unicode.rs` |
| Automatic refresh | done | `e2e/editing.spec.ts:7` |
| Scroll position preservation | untested | |
| PDF export | done | `e2e/flows.spec.ts:48` |
| Annotations (optional) | missing | |
| Keep last good PDF | done | `tex.rs` `failed_build_reports_the_line_and_keeps_the_last_pdf`; `ft/build.test.ts` |
| Shell escape off, imported projects untrusted | **partial: fails on Windows** | File reading is not contained there (see top). Linux: `tex.rs` `untrusted_projects_cannot_run_code_or_reach_outside`, `hostile_biber_conf_is_ignored_when_untrusted` |

## 10. Scientific writing tools

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| BibTeX and BibLaTeX management | done | `ui/references/`; `ft/academic.test.tsx` |
| DOI import | done against a mock | `crates/app/src/doi.rs`, `crates/app/tests/doi.rs`; `e2e/academic.spec.ts:13` |
| Citation search, key generation, duplicates | done | `ft/academic.test.tsx` |
| Cross-reference navigation, equation/table/figure index | done | `model/src/outline.ts`; `model.test.ts`; `e2e/intelligence.spec.ts:3` |
| Nomenclature, symbol definitions, SI units | done | `ui/symbols/`; `e2e/academic.spec.ts:53` |
| Glossaries and abbreviations | partial | Generates its own abbreviation list; no `\gls` support and no `makeglossaries` pass |
| Document statistics | done | `model/src/stats.ts`; `e2e/academic.spec.ts:53` |
| Academic templates | done | `templates/` (7); `tex.rs` `every_template_compiles`. No journal templates |
| Reusable snippets | partial | Equations only |
| Missing file and reference detection | done | `model/src/checks.ts`; `model.test.ts`; `e2e/academic.spec.ts:53` |
| Plan Zotero, Crossref, arXiv, OpenAlex | partial | Crossref is reached through DOI lookup; nothing recorded for the others |
| Online retrieval optional | done | Sent only on request (`doi.rs`) |

## 11-14. Data Analysis application

No second application, Python worker or dataset model exists.

| Section | Requirement group | Status | Reusable today |
| --- | --- | --- | --- |
| 11 | Scientific UI: explorer, data grid, config, graph, results, inspector, logs, provenance | missing | Shell, themes, commands, panels in `src/` |
| 12 | Import CSV, TSV, XLSX, JSON, MAT, HDF5, Parquet, text; previews, types, units, uncertainty, versions, hashes | missing | CSV/TSV/XLSX parsing in `model/src/tableImport.ts`, `ui/table/xlsx.ts` |
| 13 | Non-destructive pipeline: all listed operations, serializable, editable, comparable | missing | |
| 14.1-14.3 | Descriptive statistics, regression and fitting, tests | missing | |
| 14.4-14.5 | Numerical and engineering analysis, parameter sweeps | missing | |

## 15. Plot builder

A plot builder exists inside Litcius TeX (`ui/plot/`, PGFPlots).

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Line, scatter, bar, histogram, error bars | done for PGFPlots | `ft/drawings.test.ts`; `e2e/drawings.spec.ts:22` |
| Box, heatmap, contour, regression, residual, spectral, subplots | missing | |
| Labels, units, log scales, legend, annotations, grid, lines, markers, colors, size | partial test | `ui/plot/types.ts`; tests cover only part of these options |
| Axis ranges, fonts, DPI | missing | |
| Export PGFPlots LaTeX | done | `e2e/drawings.spec.ts:22` |
| Export SVG, PNG | untested for plots | `ui/plot/index.tsx` (diagram SVG is tested) |
| Export PDF, PGF, CSV | missing | PDF export of drawings was in progress |
| Regenerable from data and configuration | partial | Plot links its data file and reopens; no automatic regeneration |

## 16-22. Artifacts, dependencies, impact, Supporting Information

| Section | Requirement | Status | Note |
| --- | --- | --- | --- |
| 16 | Artifact types, stable ids, hashes, dependencies, schema validation, migration | missing | In progress: `crates/workspace`, `protocol/` |
| 16 | Document interoperability | missing | In progress: `WORKSPACE_PROTOCOL.md`, `ARTIFACT_SPECIFICATION.md` |
| 17 | DAG, up/downstream, change and missing detection, order, cycles, states | missing | |
| 17 | Incremental computation, keep last good generation, graph view | missing | |
| 18 | Research Artifacts panel, drag into manuscript | missing | |
| 18.1-18.2 | Linked figures and tables | missing | `\includegraphics` and `\input` work by hand |
| 18.3 | Value macros: path resolution, names, collisions, precision, units, escaping | missing | |
| 19 | Provenance inspector and navigation | missing | SyncTeX and labels exist |
| 20 | Automatic, manual, selective, batch regeneration; staging; cancel; debounce | missing | Process cancel and atomic writes exist in `core/` |
| 21 | Impact report, previous/current values | missing | |
| 21.1-21.2 | Claim links, anchors, review states | missing | |
| 22 | Supporting Information manager and document | missing | |

## 23-27. Snapshots, diff, reproducibility, audit, validation

| Section | Requirement | Status | Note |
| --- | --- | --- | --- |
| 23 | Publication snapshot: freeze, datasets, environment lock, checksums, verify, compare, export, restore elsewhere | missing | 7.1 snapshots are editable local copies, restored in place |
| 24 | Research diff | missing | Only text diffs for sync conflicts, recovery and history |
| 25 | Reproducibility verification and classification | missing | |
| 26 | Research activity log | missing | Git history is not an audit log |
| 27 | Broken refs, citations, duplicate labels, missing files, compile errors, severity levels | done | `model/src/checks.ts`, `ui/check/`; `model.test.ts`; `e2e/academic.spec.ts:53` |
| 27 | Artifact, provenance, claim, unit, generation and snapshot checks; readiness report | missing | |

## 28. Cross-application communication

| Requirement | Status | Note |
| --- | --- | --- |
| File watching | done | `core/src/watch.rs` |
| Workspace discovery, manifests, cross-app navigation, coordination | missing | |
| No mandatory background service | done | By design |
| Safe concurrent metadata writes by two apps | missing | Revision check and atomic writes (`files.rs`) are a base; no lock |
| Evaluate optional IPC | missing | |

## 29. Synchronization and version control

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Google Drive, OneDrive | deferred | Owner decision; no code |
| Synchronized local directories | untested | Retry on busy files (`core/src/retry.rs` tests); no test against a sync client |
| Offline, queue, reconnect, sync after save | done against a mock | `gh/tests/schedule.rs`; `e2e/github.spec.ts:26` |
| Conflict detection and resolution | done against a mock | `gh/tests/merge.rs`; `e2e/github.spec.ts:50` |
| OS credential storage | done | `gh/tests/account.rs`; `e2e-desktop/run.mjs` |
| Selective sync, exclusions | partial | `.gitignore` entries and the 100 MB skip; no UI |
| Init, stage, commit, push, pull, history | done against a mock | `gh/tests/connect.rs`, `merge.rs` |
| Clone, branch management | missing | |
| Diff inspection | partial | History panel and conflict view |
| Grouped automatic commits | done | `schedule.rs` `autosaves_are_grouped_and_manual_saves_are_immediate` |
| No force push, no silent loss | done | `merge.rs` |
| One provider, coordinated between both apps | missing for two apps | One app today |

Nothing has been verified against real GitHub.

## 30. Optional AI

All features are **missing**. The requirements "no mandatory service" and "complete disablement"
hold trivially. The specification makes AI optional.

## 31. Security and privacy

| Requirement | Status | Evidence / gap |
| --- | --- | --- |
| Local by default, no telemetry | done | CSP in `src-tauri/tauri.conf.json`; offline run `e2e/editing.spec.ts:7` |
| Secure credentials | done | `gh/tests/security.rs` |
| Path validation, archive protection | done | `paths.rs` tests; `files.rs` `zip_import_is_safe`, `path_escapes_are_rejected_through_dispatch` |
| No automatic script execution | done on Linux; not proven on Windows | `tex.rs` `untrusted_projects_cannot_run_code_or_reach_outside` (MiKTeX caveat in SECURITY.md) |
| Authorization for custom Python | missing | No Python yet |
| Process cancellation | done | `tex.rs` |
| Resource limits | partial | Timeouts and size limits; no memory or CPU limit |
| Restricted shell escape | done | `tex.rs` |
| Separate generated and authored content | partial | Build folder; marked generated regions (`ft/academic.test.tsx`) |
| Interrupted operations | partial | Atomic writes, recovery; no staged multi-file generation |
| Validate imports | done | ZIP, XLSX (`ft/builders.test.ts` "refuses hostile workbooks"), SVG/XML not executed |
| No false sandbox claim | done | SECURITY.md says it is not a sandbox |
| Protect confidential data in exports | partial | ZIP export omits `.litcius/` and `.git/`; no publication archive |

## 35. Testing requirements

| Kind | Status |
| --- | --- |
| Unit, integration, end-to-end, LaTeX round-trip | present |
| Sync conflict, offline recovery, security regression | present (GitHub against a mock) |
| Scientific numerics, workspace schema, dependency graph, artifacts, provenance, impact, publication snapshot, research diff, reproducibility | missing with their features |

Abnormal scenarios: unsupported environments and external modifications are covered; invalid CSV is
covered only for table import and plots; missing figures only as a check issue. The rest are missing.
Scroll, zoom, outline and several editor features above have no test.

## 36. Acceptance criteria

| # | Criterion | Status |
| --- | --- | --- |
| 1 | TeX works independently and offline | done on Linux; Windows has 2 failing tests |
| 2 | Data Analysis works offline | missing |
| 3 | Both apps open one workspace | missing |
| 4 | Artifacts usable in standard formats | missing |
| 5 | Figures and tables linked into LaTeX | missing |
| 6 | Numerical results referenced in manuscript | missing |
| 7 | Changed datasets detected | missing |
| 8 | Dependents regenerated | missing |
| 9 | Failed regeneration keeps previous results | missing (only the last PDF is kept) |
| 10 | Figure provenance inspectable | missing |
| 11 | Linked claims in impact reports | missing |
| 12 | Interpretations not rewritten | missing feature; nothing rewrites prose today |
| 13 | Supporting Information | missing |
| 14 | Publication snapshots unchanged | missing |
| 15 | Snapshots verifiable | missing |
| 16 | Reproducibility classified | missing |
| 17 | Unsupported LaTeX preserved | done |
| 18 | Exports compile elsewhere | done on Linux (`e2e/flows.spec.ts:48`) |
| 19 | Offline recovery and sync conflicts tested | done against a mock |
| 20 | Synthetic research demonstration (section 34) | missing |

## Litcius TeX gaps ranked by user value (sections 7-10)

1. Fix the Windows failures: untrusted builds can read outside files, and a Korean-path build fails (9, 31).
2. Import a Git or GitHub repository (7.1).
3. Glossaries: `\gls` with a `makeglossaries` pass (10). Likely fails today because latexmk runs with `-norc`; not verified.
4. User-defined text snippets (7.2, 10).
5. Test the PDF viewer basics and keep the scroll position across rebuilds under test (9).
6. More environments and code listings editable in visual mode (7.3).
7. Test multiple root documents, collapsible sections, command help and suggestions (7).
8. Vertical borders per cell (8.1).
9. Test Tectonic or label it unsupported (9).
10. Zotero and other metadata sources; journal templates (10).
11. PDF annotations; LaTeX language server evaluation; richer diagrams.

Also known outside the specification's wording: visual mode is slow on large documents.
