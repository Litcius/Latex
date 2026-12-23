# Design decisions

| # | Decision | Reason |
| --- | --- | --- |
| 1 | Tauri 2 (stable), not the 3.0 alpha | The product needs a stable base |
| 2 | Core logic in a crate without Tauri | Tested without a window; reused by the dev server |
| 3 | Hand-written lossless parser in TypeScript instead of Tree-sitter | LaTeX is macro-extensible; the visual editor needs exact ranges and tolerant fallback in the UI process. No WASM or grammar to maintain. Revisit if large files parse too slowly |
| 4 | Block editor over the source, not ProseMirror/TipTap | A ProseMirror document would be a second source of truth and need whole-document serialization, which breaks the lossless invariant. It is used only inside a single block (`src/features/visual/InlineEditor.tsx`) |
| 5 | Revision = SHA-256 of the bytes | Timestamps are unreliable across sync clients and filesystems |
| 6 | Loopback dev server for end-to-end tests | Drives the real UI, core and TeX in a normal browser on CI |
| 7 | App data as plain files, SQLite deferred | No query workload yet; the bibliography works from `.bib` files |
| 8 | Dependencies must be compatible with GPL-3.0 | The license of the project (below) |
| 9 | GitHub is the only sync provider at first | Owner decision, 2026-12-22 |
| 10 | `git2` (vendored libgit2) instead of the Git CLI | Works without Git installed; never runs hooks or configured programs; credentials pass through a callback, not URLs or process arguments. License: GPL-2.0 with a linking exception |
| 11 | One repository until the owner creates `litcius/workspace` and `litcius/data-analysis` | Shared code changes together while the contracts are young |
| 12 | The protocol is `crates/workspace` (Rust reference) and `protocol/` (JSON Schemas, fixtures), with no dependency on other Litcius crates | It can be split into its own repository |
| 13 | Data Analysis is a second Tauri app in this repository reusing shared code | Same stack and platform targets |
| 14 | GitHub stays the only sync provider; Google Drive and OneDrive are deferred, although the master specification lists them | Owner decision |
| 15 | The dependency graph is derived from per-artifact manifest files | No central file that two applications must rewrite; plain files stay authoritative |
| 16 | Artifact state such as stale is computed from content hashes, not stored | Stored state goes out of date when files change outside Litcius. Running or failed jobs and frozen membership are not derivable from hashes and need their own records |
| 17 | Python worker: a separate process, line-delimited JSON over stdio, no network; numerics through NumPy and SciPy (statsmodels only in tests) | Crashes and cancellation stay outside the app; established numerics. This alone is not a sandbox |
| 18 | Python is [bundled](python-runtime.md) with Data Analysis only; the two apps have separate installers (owner, 2026-12-22) | Works offline without setup; TeX stays small; one numerics version for reproducibility |
| 19 | `Litcius/Litcius` (paper search; Electron, Next.js, Express) is not reused now | No overlap; a possible source for Litcius Reference |

## License

**GPL-3.0-only** (owner, 2026-12-23), text in [LICENSE](../../LICENSE), except `templates/`, which is
**MIT** ([text](../../templates/LICENSE)) because it is copied into users' documents.
Anyone who distributes a changed Litcius must publish its source under the same license.
The libraries the applications contain are under licenses that may be combined with it (checked
2026-12-23 from the Cargo, npm and Python package metadata).

Open: `protocol/` is meant for other programs and would suit a permissive license; until the owner
decides, it is GPL-3.0-only as well.
