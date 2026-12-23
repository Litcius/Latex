# Development

[Architecture](../../ARCHITECTURE.md) · [Security](../../SECURITY.md) ·
[Design decisions](../design-decisions/README.md) · [CI runners](runners.md) ·
contracts in [docs/architecture](../architecture/) and
[WORKSPACE_PROTOCOL.md](../../WORKSPACE_PROTOCOL.md).

## Layout

| Path | Content |
| --- | --- |
| `src/`, `src-tauri/` | Litcius TeX interface and desktop shell |
| `apps/data-analysis/` | Litcius Data Analysis interface and shell |
| `packages/latex-model/` | Lossless LaTeX parser and editing |
| `crates/` | `core`, `github`, `app`, `analysis`, `workspace`, `impact`, `si`, `shell`, `devserver` |
| `worker/` | Python computation worker |
| `protocol/` | Workspace schemas and fixtures |
| `packaging/python/` | Builds the bundled Python runtime |

## Set up

Stable Rust with `clippy` and `rustfmt`, Node 22, Python 3.13, TeX Live. The
packages Linux needs are listed in [`.github/ci/Dockerfile`](../../.github/ci/Dockerfile).

```sh
npm ci
python -m venv .venv && . .venv/bin/activate
pip install --require-hashes -r worker/requirements-dev.txt
export LITCIUS_PYTHON="$(command -v python)"   # used by tests and debug builds
```

Run the applications with `npx tauri dev` in `src-tauri/` or
`apps/data-analysis/src-tauri/`.

## Checks

```sh
npm run typecheck && npm run lint && npm test && npm run build
npx tsc --noEmit -p apps/data-analysis/tsconfig.json
npx vitest run --config apps/data-analysis/vitest.config.ts
npm run build:analysis
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
LITCIUS_REQUIRE_TEX=1 LITCIUS_REQUIRE_PYTHON=1 cargo test --workspace
python -m pytest worker/tests
cargo build -p litcius-devserver && npx playwright install chromium
npm run e2e && npx playwright test -c apps/data-analysis/playwright.config.ts
```

The desktop tests (Linux only) are in `e2e-desktop/`; the steps are in the
`desktop` job of `.github/workflows/ci.yml`. Run only the checks that cover what
you changed; CI runs the rest.
