# Handoff

Working branch: `claude/practical-pascal-n6iok5`. The user writes in Korean.

## How to resume

1. Read [ROADMAP.md](ROADMAP.md), then [the gap analysis](docs/specification/gap-analysis.md).
   The [master specification](docs/specification/master-specification.md) is authoritative; never edit it.
2. `git status` and `git log`. Keep uncommitted work; do not assume it is finished.
3. Run the checks below before building on uncommitted changes.

## How work is organized

The coordinator owns architecture, contracts, docs, review and commits. All coding
is delegated to subagents with exclusive directory ownership. The coordinator
reruns every suite before committing.

## State (2026-12-22, last commit `07a557b`)

- Litcius TeX is implemented and tested on Linux: offline IDE, visual editing, builders,
  bibliography and symbol tools, plots, diagrams, checks, GitHub sync against a mock.
- All 14 earlier scenarios in [docs/testing/acceptance.md](docs/testing/acceptance.md) have a
  passing automated test. 43 end-to-end tests passed at `07a557b`.
- Unsigned Windows, macOS and Linux installers were built from `83e829e`.
- The research ecosystem (specification sections 6, 11-28) is not implemented.
- CI run 50991784340 (`07a557b`) is the first to compile LaTeX on Windows. Front end, end-to-end,
  desktop, macOS and Ubuntu Rust passed; `windows-tex` **failed**; `rust (windows-latest)` was still
  running when this was written. Check with
  `gh api repos/Litcius/Latex/actions/runs/50991784340/jobs` (REST only; `gh run` and `gh pr` do not
  work). Logs: `gh api repos/Litcius/Latex/actions/jobs/157423825741/logs`.

## Windows failures (fix first)

`crates/core/tests/tex.rs` passes on Windows (14 tests). Two tests in `crates/core/tests/unicode.rs` fail:

1. **Security.** `a_standalone_document_compiles_alone_and_cannot_read_outside`: an untrusted build
   succeeded where it had to fail, and the PDF contains the text of a file outside its folder.
   By the test's inputs this is the `\input` of an absolute `C:/...` path, so `openin_any=p` does not
   hold there with TeX Live. Check whether normal untrusted project builds are affected too (likely,
   not verified). SECURITY.md currently claims TeX Live enforces the limit.
2. `a_project_with_hangul_and_spaces_compiles_and_syncs_positions`: the build does not succeed;
   latexmk's code page switching shows in the log. Cause not established.

## In progress (uncommitted when written)

- Changes across `src/`, `packages/`, `e2e/`, `crates/`, `src-tauri/`: among them a Korean UI
  (`src/i18n/`), accessibility tests (`e2e/a11y.spec.ts`), word count in a worker, drawing export,
  project trust and single-run request handling, a rule that MiKTeX compiles only trusted or locally
  created projects (with test), updates to SECURITY.md and the IPC contract, a user guide.
- M0/M3 protocol: `crates/workspace`, `protocol/`, `WORKSPACE_PROTOCOL.md`, `ARTIFACT_SPECIFICATION.md`.

## Next actionable step

Fix the two Windows failures, verify and commit the in-progress work (all checks below), then finish
the Workspace Protocol and start the M3 acceptance criteria in the roadmap with synthetic fixtures.

## Later

- Git repository import; other items in the gap analysis ranking.
- User guide (being written in `docs/user-guide/`), development guide (`docs/development/` is empty),
  README.md and CHANGELOG.md. PROVENANCE.md and REPRODUCIBILITY.md come with M6 and M9.
- The owner tests the Windows installer with a real GitHub account.

## Checks

`npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run e2e`,
`cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`,
`LITCIUS_REQUIRE_TEX=1 cargo test --workspace`. Desktop: `npm run e2e:desktop` (see the CI job).

Ubuntu 24.04 needs the packages in `TAURI_DEPS` and `TEX_DEPS` from
`.github/workflows/ci.yml`. This cloud environment blocks GitHub sign-in endpoints.

## Decisions to respect

See [docs/design-decisions](docs/design-decisions/README.md). In short: one repository until the
owner creates the others; the protocol depends on no Litcius crate; GitHub is the only sync
provider; the dependency graph comes from manifests and staleness from hashes; the Python worker is
a separate offline process over stdio.

`Litcius/Litcius` is a paper search platform (Electron, Next.js, Express). It does not overlap with
this work; it may later be a source for Litcius Reference.

## Known issues

- Nothing GitHub-related has been tried against real GitHub.
- Windows: file containment of untrusted builds fails, and a Korean-path build fails (above).
- Visual mode is sluggish on large documents.
- `npm audit` reports DOMPurify through `monaco-editor`, which vendors its own copy.
  Watch for a Monaco release that updates it.
- TypeScript stays at 6.0 until typescript-eslint supports 7.
- Stale documents to fix: ARCHITECTURE.md omits `crates/app` and `crates/github`;
  SECURITY.md says OS sandboxing is on the roadmap, but no milestone contains it, and its claim that
  TeX Live enforces `openin_any` is not true on Windows.
