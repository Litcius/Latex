# Architecture

Litcius TeX is an offline-first desktop LaTeX workspace: a Rust core, a thin
Tauri shell and a React front end. Files on disk are always authoritative.

## Modules and dependency direction

```
src/ (React UI) ──> packages/latex-model (pure TS, no DOM, no dependencies)
   │
   └─ src/platform/Backend (interface) ──> TauriBackend ──> src-tauri (thin commands)
                                      └──> HttpBackend ──> crates/devserver (tests/dev only)
                                                               │
                              src-tauri and devserver ──> crates/core (no Tauri)
```

| Module | Responsibility | Must not |
| --- | --- | --- |
| `crates/core` | Path-contained filesystem, projects, ZIP, snapshots, recovery, compilation, log parsing, SyncTeX, trust | depend on Tauri or any UI |
| `src-tauri` | Register commands, windows, native dialogs, events | contain business logic |
| `crates/devserver` | Expose the same core on loopback for browser-driven end-to-end tests | ship in releases |
| `packages/latex-model` | Lossless syntax tree, block model, localized edits, table/equation/figure models | touch DOM, network or files |
| `src/platform` | `Backend` interface and implementations | leak Tauri imports elsewhere |
| `src/state` | Zustand stores: project, documents, build, settings | hold a second copy of document truth |
| `src/features/*` | One directory per feature (editor, pdf, explorer, table, equation, ...) | import another feature's internals |

The wire contract is [docs/architecture/ipc-contract.md](docs/architecture/ipc-contract.md).

## Invariants

1. **LaTeX is the source of truth.** Visual tools never serialize a whole
   document. They emit `TextEdit { from, to, insert }` against a known source.
2. **Lossless parse.** For every string `s`, `print(parse(s)) === s`. Nodes hold
   source ranges. Unknown constructs become raw nodes, never errors.
3. **Unrelated bytes do not change.** Every byte outside an edit's range is
   identical before and after a visual edit, line endings included.
4. **One open document, one text buffer.** The Monaco model owns text and undo
   history; visual edits are applied through it, so undo works across modes.
5. **No silent overwrite.** Saves carry the revision they were based on; a
   mismatch is a `conflict` the user must resolve.
6. **Nothing leaves the machine** unless the user configures it.
7. **`.litcius/` is optional.** Deleting it never breaks compilation.

## Security summary

Projects are untrusted input, including `.litcius/project.json`. Trust is stored
in the application data directory, never in the project. See [SECURITY.md](SECURITY.md).

## Decisions

See [docs/design-decisions](docs/design-decisions/README.md).
