# Research workspace operations

Litcius TeX's view of a [Workspace Protocol](../../WORKSPACE_PROTOCOL.md) workspace. Same
transports, errors and `projectId` as the [backend contract](ipc-contract.md); wire types are at
the end of `src/platform/types.ts` (`ResearchOperations`, not yet joined to `Operations`). Code: `crates/app/src/research.rs`.

## Which folder is the workspace

The nearest folder, from the project folder up to four levels above it, that has
`.litcius/workspace.json`. Failing that, the project folder if it has `results/manifests/`.
Otherwise there is none. Nothing is created except by `researchInit` and `researchRegister`.

**A workspace above the project** (for example the project is `manuscript/`) is not read until
the user allows it. Until then `researchStatus` returns `access: "required"` with the root and no
artifacts, having only tested that the marker file exists; every other operation fails with
`notTrusted` and `detail.reason: "workspaceAccess"`. The UI must show the root and ask, then call
`researchAllow` with that exact root. The permission lets this project read artifacts, register
manifests in that workspace and copy artifact files into itself. It is stored in the app data
directory, per project folder, never in a project, and can be withdrawn. It grants nothing else:
`fs*` operations and the compiler stay confined to the project. It is unrelated to compile trust.

## Compile folder and linked copies

The core always runs TeX in the project folder (`crates/core/src/build.rs`), whatever folder the
root document is in, with `openin_any=p`, which refuses `..`. So:

* an artifact inside the project is referenced by its project-relative path, with no copy;
* an artifact outside the project is copied to `linked/<workspace path>` and referenced there.

The alternative, compiling from the workspace root, would let TeX read the whole workspace from a
project the user opened narrowly, would need changes to building, SyncTeX and export, and would
leave the manuscript folder unable to compile on its own (journal upload, ZIP export, co-author).
The price of copies is that they can fall behind. `linked/litcius-links.json` records each copy and
the hash it was made from; `researchStatus` reports each as `current`, `outdated`, `edited`,
`missing` or `orphaned`, and `researchRefresh` updates them. A copy that was edited, or a file in
`linked/` that Litcius did not write, is never overwritten. Commit `linked/` with the manuscript.

In both cases the project compiles with plain `latexmk` run in the project folder:
`latexmk -pdf main.tex`, or `latexmk -pdf manuscript/main.tex` when the workspace is the project.
`latexmk -cd` from the second layout would not find the files.

## Operations

| Operation | Args (plus `projectId`) | Result |
| --- | --- | --- |
| `researchStatus` | | `ResearchStatus` |
| `researchAllow` | `root, allow` | `ResearchStatus` |
| `researchArtifact` | `artifactId` | `ResearchArtifact` |
| `researchInsert` | `artifactId, path, macroName?, buffers?` | `ResearchInsert` |
| `researchLocate` | `reference`, or `path, line, column, text?` | `{ artifactId, certainty }` |
| `researchRefresh` | | `{ updated, skipped: [{ path, reason }] }` |
| `researchInit` | `name?` | `ResearchStatus`; `exists` if a folder above is a workspace |
| `researchRegister` | `artifactId, type, path, name?, dependencies?` | `ResearchArtifact`; `conflict` if the id exists |
| `researchRecover` | `force?` | `{ recovered: [{ id, outcome, message? }], status }` |

Errors use the contract codes. A busy or newer-version workspace appears as `conflict` or
`invalidInput`.

**Recover** finishes or undoes publications that were interrupted (Workspace Protocol, section 7).
`outcome` is `rolledBack`, `completed` or `blocked` (with `message`; nothing was changed for that
one). `force` also handles journals written on another computer. It changes result files in the
workspace, including one above the project that the user allowed, so call it only when the user
asks, typically when `publicationPending` is true; it never runs by itself. While a publication is
actually running it answers `conflict`. The TypeScript types are `ResearchRecoveryOperations`.

**Artifact.** `manifest` is the whole manifest, unknown fields included. `inputs` compares the
hash recorded at generation with the file now; `changed` is null when either is unknown.
`unknown` lists metadata the manifest does not have (`name`, `format`, `contentHash`,
`createdAt`, `modifiedAt`, `validation`, `generation`, `generator`, `generatorVersion`,
`generatedAt`, `configuration`); software versions and parameters appear only if the producer
recorded them in `generation`. `previousOutput` is the file the last publication replaced.

**Insert** never writes the manuscript. `snippet` goes at the cursor. `preamble` holds edits for
the root document (`path`): the target itself if it has `\begin{document}`, else the configured or
detected root. `from`/`to` count UTF-16 units of the text they were computed from: `buffers[path]`
if the editor sent it (`baseRev: null`), else the file (`baseRev` is its revision). Apply them
only to that text. `preamble` is null if no preamble was found; `packages` and `inputs` then say
what to add. Both `path` and `macroName` refer to what the user chose: inserting a
`*.values.json` artifact uses its macro file, and a set with several values needs `macroName`
(else `invalidInput` with `detail.names`). The only file insert writes is a linked copy.

| Artifact file | Snippet | Preamble |
| --- | --- | --- |
| pdf, png, jpg, eps | `figure` with `\includegraphics[width=\linewidth]`, `\caption`, `\label{fig:<id>}` | `graphicx` |
| tex/tikz/pgf of a figure or spectrum | `figure` with `\input` | packages its content shows |
| tex of a table | `table` with `\input`, `\label{tab:<id>}`; bare `\input` if it has its own environment | packages its content shows |
| macro file (value) | `\Name{}` | `\input` of the macro file, if absent |
| other tex | `\input` | packages its content shows |

The caption is the artifact's name, escaped, or empty. Anything else is `invalidInput`. A missing
file is `notFound`; an incomplete publication or half-arrived generation is `conflict`; a stale,
failed, unknown or conflicting artifact is inserted with a `warnings` entry. Package detection is
by a short list of commands, so unusual packages must be added by hand.

**Locate** answers only on evidence, else `{ artifactId: null, certainty: "none" }`.

| Certainty | Evidence |
| --- | --- |
| `path` | an `\input` or `\includegraphics` argument (or `reference`) naming exactly one artifact or linked copy; without extension, only if one candidate file exists |
| `macro` | a macro defined by exactly one macro artifact; at a position, also only if the document inputs that file |
| `marker` | inside a `figure` or `table` with `\label{fig:<id>}` or `tab:<id>`, whose file references, if any, agree |

`column` is the editor's 1-based UTF-16 column. PDF positions go through `synctexInverse` first.

## Changes

`researchChanged { projectId, paths }` (workspace-relative) is sent when a manifest or an
artifact file changes, debounced, by the core's watcher run on the workspace root. Refetch status.
`.litcius/dependencies.json` and the journal folder are polled twice a second (the paths sent are
`.litcius/dependencies.json` and `.litcius/journal`). A publication shorter than that sends only the
event for its files; a publisher that dies without touching anything further sends nothing new.
Watching starts with the first granted research operation on the project.

## Performance

One workspace object is kept per project. Unchanged manifests are not parsed again and unchanged
files older than three seconds are not rehashed. With 1,000 artifacts a release build computes
status in about 20 ms after the first time (Linux, local disk).

Change impact and claim operations (`researchImpact`, `researchClaim*`, `researchAudit`) are in
[impact.md](impact.md).
