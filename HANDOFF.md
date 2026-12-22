# Handoff

Working branch: `claude/practical-pascal-n6iok5`. The user writes in Korean.

## How work is organized

The coordinator owns architecture, contracts, docs, review and commits. All coding
is delegated to Sonnet agents with exclusive directory ownership. The coordinator
reruns every suite before committing.

## State

Implemented, committed and tested on Linux: M0-M2, M4, the M5 builders and
managers, and GitHub sync against a mock. All 14 acceptance scenarios have a passing
automated test; see docs/testing/acceptance.md. The Installers workflow (manual
dispatch) builds unsigned Windows, macOS and Linux packages as artifacts.

## In progress

1. Rust: intermittent Windows sync failure with libgit2's "no error", LaTeX tests on
   Windows, Hangul and spaces in paths, `buildStandalone`.
2. Visual mode: large-document typing latency, external changes right after a save.

## Next

- The owner tests the Windows installer with a real GitHub account.
- User guide, development guide, M6 (accessibility, performance and security review).
- PDF export of plots and diagrams through `buildStandalone`.
- M7 (AI, extensions, research workflows) is not started. Google Drive and OneDrive are deferred.

## Checks

`npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run e2e`,
`cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`,
`LITCIUS_REQUIRE_TEX=1 cargo test --workspace`.

Ubuntu 24.04 needs the packages in `TAURI_DEPS` and `TEX_DEPS` from
`.github/workflows/ci.yml`. This cloud environment blocks GitHub sign-in endpoints.

## Known issues

- `npm audit` reports DOMPurify through `monaco-editor`, which vendors its own copy.
  Watch for a Monaco release that updates it.
- TypeScript stays at 6.0 until typescript-eslint supports 7.
