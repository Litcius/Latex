# Design decisions

| # | Decision | Reason |
| --- | --- | --- |
| 1 | Tauri 2 (stable), not the 3.0 alpha | The product needs a stable base |
| 2 | Core logic in a crate without Tauri | Tested without a window; reused by the dev server |
| 3 | Hand-written lossless parser in TypeScript instead of Tree-sitter | LaTeX is macro-extensible; the visual editor needs exact ranges and tolerant fallback in the UI process. No WASM or grammar to maintain. Revisit if large files parse too slowly |
| 4 | Block editor over the source, not ProseMirror/TipTap | A ProseMirror document would be a second source of truth and need whole-document serialization, which breaks the lossless invariant. It may later be used inside one paragraph block |
| 5 | Revision = SHA-256 of the bytes | Timestamps are unreliable across sync clients and filesystems |
| 6 | Loopback dev server for end-to-end tests | Drives the real UI, core and TeX in a normal browser on CI |
| 7 | App data as plain files, SQLite deferred | M1 has no query workload; SQLite arrives with the reference library |
| 8 | Dependencies must be MIT/Apache/BSD/MPL compatible | Keeps the license choice open |
| 9 | GitHub is the only sync provider at first | Owner decision, 2026-12-22 |
| 10 | `git2` (vendored libgit2) instead of the Git CLI | Works without Git installed; never runs hooks or configured programs; credentials pass through a callback, not URLs or process arguments. License: GPL-2.0 with a linking exception |

## License: recommendation pending owner approval

**MPL-2.0** is recommended. Changes to Litcius files stay open, while templates,
extensions and institutional integrations can use other licenses. Alternatives:
Apache-2.0 (maximum adoption, allows closed forks) and AGPL-3.0 (strongest
copyleft, discourages some institutional use). Until the owner decides there is
no `LICENSE` file and the code must not be distributed publicly as open source.
