# Handoff

Working branch: `claude/practical-pascal-n6iok5`. The user writes in Korean.

## How work is organized

The coordinator owns architecture, contracts, docs, review and commits. All coding
is delegated to Sonnet agents with exclusive directory ownership. The coordinator
reruns every suite before committing.

## Done and committed

- `crates/core`, `crates/devserver`, `src-tauri`, `templates`: full offline backend.
- `crates/github`: GitHub sync service, tested against a mock and local remotes.
- `packages/latex-model`: lossless parser, blocks, tables, equations, figures, checks.
- `src`, `e2e`: M1 editor.

## In progress (uncommitted until reviewed)

1. Wiring `crates/github` into both transports, with a mock GitHub in the dev server.
2. GitHub UI, SyncTeX inverse-search flake, more end-to-end coverage.
3. M2 builders in `src/features/{table,equation,figure}`.

## Next

- Drive the real Tauri window (WebKitWebDriver); check CSP, dialogs, closing, killing the process.
- Verify sign-in and push with a real GitHub account on the owner's computer.
- M4 visual mode on `blocks()`, then M5. Google Drive and OneDrive are deferred.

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
