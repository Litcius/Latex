# Handoff

Working branch: `claude/practical-pascal-n6iok5`.

## How work is organized

The coordinator owns architecture, contracts, docs, review and commits. Coding is
delegated to Sonnet agents with exclusive directory ownership:
Rust (`crates`, `src-tauri`, `templates`), model (`packages/latex-model`) and
UI (`src`, `e2e`, root JS config).

## State

Wave 1 (M0/M1 plus the model layer for M2/M4) is being implemented. If this file
still says so and the directories above are empty, wave 1 was interrupted: restart
from ARCHITECTURE.md and docs/architecture/ipc-contract.md.

## Next

1. Review and integrate wave 1, run every suite, launch the real Tauri window.
2. M2 builders on the `latex-model` table, equation and figure APIs.
3. M4 visual mode on `blocks()`; then M5.
4. GitHub sync (`crates/github`) is built in parallel, then wired into both transports and the UI.
   Google Drive and OneDrive are deferred by the owner.

## Environment

Ubuntu 24.04 needs the packages in `TAURI_DEPS` and `TEX_DEPS` from
`.github/workflows/ci.yml`, installed through apt.
