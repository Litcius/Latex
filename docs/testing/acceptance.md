# Acceptance scenarios

Status is `pass` only when the named automated test, or a recorded manual run, passed.

| # | Scenario | Milestone | Status | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Import multi-file Overleaf project and compile | M1 | pass | `e2e` ZIP import; `crates/core` TeX tests |
| 2 | Edit and compile offline | M1 | pass | `e2e` run with non-local requests blocked |
| 3 | Create a complex table visually | M2 | pass | `e2e/builders.spec.ts` |
| 4 | Reopen and modify that table | M2 | pass | `e2e/builders.spec.ts` |
| 5 | Create and modify an equation | M2 | pass | `e2e/builders.spec.ts` |
| 6 | Subfigure layouts | M2 | pass | `e2e/builders.spec.ts` |
| 7 | SyncTeX both directions | M1 | pass | `e2e/editing.spec.ts`; Rust round-trip tests |
| 8 | Actionable diagnostics from a failed build | M1 | pass | `e2e/editing.spec.ts` |
| 9 | Save offline, sync after reconnecting | M3 | pass | `e2e/github.spec.ts` against a mock GitHub; real GitHub not verified |
| 10 | Resolve a sync conflict, keep both versions | M3 | pass | `e2e/github.spec.ts` against a mock GitHub |
| 11 | Preserve unsupported commands in visual editing | M4 | pass | `e2e/visual.spec.ts`; property tests in `packages/latex-model` |
| 12 | Reorder blocks, preserve unrelated source | M4 | pass | `e2e/visual.spec.ts`; property tests in `packages/latex-model` |
| 13 | Recover unsaved work after a crash | M1 | pass | `e2e` reload; real desktop app killed with SIGKILL in `e2e-desktop` |
| 14 | Compile an exported project with plain LaTeX | M1 | pass | `e2e/flows.spec.ts` |
