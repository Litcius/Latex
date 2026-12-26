# Backend contract

One operation set, two transports. Tauri: `invoke(name, args)`. Dev server:
`POST /rpc/{name}` with a JSON body, and `GET /events` (SSE). JSON is camelCase;
args are a single object. The Tauri command is `rpc({ name, args, requestId })`:
Tauri sends a request a second time when the first answer does not reach the page
(for one, during a reload), so each call carries a new `requestId` and a repeated
one gets the first reply without running again. The dev server has no such resend
and takes no id. Failures are `{ code, message, detail? }` where `code` is
`notFound | exists | conflict | invalidPath | notTrusted | invalidInput | toolMissing | cancelled | io`.

All `path` values are **project-relative, `/`-separated**. The backend rejects
absolute paths, `..`, and symlinks that resolve outside the root.

```ts
type Rev = string;                       // sha256 of file bytes
type Engine = "pdflatex" | "xelatex" | "lualatex" | "tectonic";
interface FileNode { path: string; name: string; kind: "file" | "dir"; size: number; children?: FileNode[] }
interface BuildConfig { rootDocument: string | null; engine: Engine; useLatexmk: boolean; extraArgs: string[];
  buildDir: string; timeoutSecs: number; autoCompile: boolean; shellEscape: boolean }
interface ProjectInfo { id: string; root: string; name: string; trusted: boolean; config: BuildConfig; rootCandidates: string[] }
interface TextFile { path: string; text: string; rev: Rev; encoding: "utf-8" | "utf-8-bom" | "latin1" }
interface Diagnostic { severity: "error" | "warning" | "info"; message: string; file: string | null; line: number | null;
  source: "latex" | "bibtex" | "biber" | "engine"; hint: string | null; context: string | null }
interface BuildResult { buildId: string; status: "success" | "failed" | "cancelled" | "timeout"; durationMs: number;
  pdfAvailable: boolean; pdfRev: Rev | null; diagnostics: Diagnostic[]; log: string; command: string }
interface Toolchain { tools: { name: string; path: string | null; version: string | null }[]; distribution: string | null }
interface Snapshot { id: string; createdAt: string; label: string | null; reason: "manual" | "auto" | "beforeRestore"; fileCount: number }
interface RecoveryEntry { path: string; text: string; baseRev: Rev | null; savedAt: string; diskRev: Rev | null }
interface SearchHit { path: string; line: number; column: number; length: number; preview: string }
```

| Operation | Args | Result |
| --- | --- | --- |
| `projectOpen` | `{ root }` (absolute) | `ProjectInfo` |
| `projectCreate` | `{ parent, name, template }` | `ProjectInfo` |
| `projectImportZip` | `{ zipPath, parent, name }`; an archive that holds only one ZIP is unpacked through it | `ProjectInfo` |
| `projectExportZip` | `{ projectId, dest }`, omits `.litcius/`, `.git/`, build output | `{ fileCount }` |
| `projectClose` | `{ projectId }` | `null` |
| `projectRecent` | `{}` | `{ root, name, openedAt }[]` |
| `projectSetConfig` | `{ projectId, config }` | `ProjectInfo` |
| `projectSetTrust` | `{ projectId, trusted }` | `ProjectInfo` |
| `fsTree` | `{ projectId }` | `FileNode` |
| `fsReadText` | `{ projectId, path }` | `TextFile` |
| `fsReadBinary` | `{ projectId, path }` | `{ base64, rev }` |
| `fsWriteText` | `{ projectId, path, text, baseRev, encoding? }`; `baseRev: null` = must not exist | `{ rev }` or `conflict` |
| `fsWriteBinary` | `{ projectId, path, base64, overwrite }` | `{ rev }` |
| `fsCreateDir`, `fsDelete`, `fsDuplicate` | `{ projectId, path }`; delete moves to the OS trash, or `.litcius/trash` | `null`; duplicate `{ path }` |
| `fsExtractZip` | `{ projectId, path, dir }`, `path` a ZIP in the project. Same checks and limits as `projectImportZip`; its `.litcius` is left out. Into the project root if the project has no other files (and no name clashes), else into a new folder in `dir` named after the ZIP (numbered if taken). Never overwrites; a failure leaves nothing; the ZIP stays. Unpacked files count as foreign for the trust exemption | `{ paths, main }`, `main` the likeliest main document or `null` |
| `fsRename` | `{ projectId, from, to }` | `null` |
| `searchProject` | `{ projectId, query, regex, caseSensitive, wholeWord }` | `{ hits, truncated }` |
| `snapshotCreate` | `{ projectId, label }` | `Snapshot` |
| `snapshotList` | `{ projectId }` | `Snapshot[]` |
| `snapshotReadFile` | `{ projectId, id, path }` | `{ text }` |
| `snapshotFiles` | `{ projectId, id }` | `string[]` |
| `snapshotRestore` | `{ projectId, id }`; snapshots current state first | `null` |
| `recoverySave` | `{ projectId, path, text, baseRev }` | `null` |
| `recoveryList` | `{ projectId }` | `RecoveryEntry[]` |
| `recoveryDiscard` | `{ projectId, path }` | `null` |
| `toolchainDetect` | `{}` | `Toolchain` |
| `toolchainChoose` | `{ dir }`; a TeX folder (the programs' folder or the installation's root) searched before all others and remembered; `null` forgets it. Not inside a recent project | `Toolchain`; `notFound` when no TeX engine is there |
| `buildRun` | `{ projectId, rootDocument? }`; a new run cancels the previous one. `rootDocument` (a `.tex` file of the project) is built this once; the settings are not changed, and layout editing is unavailable until the main document is built again | `BuildResult` |
| `buildCancel` | `{ projectId }` | `null` |
| `renderSnippet` | `{ projectId, snippet, document, slot }`; a preview of a picture in the source. `snippet` (at most 200 kB) is set after the preamble of the main document, or of `document`, with the build's engine and trust rules and never shell escape, in `.litcius/preview` (removed afterwards; ignored by sync and ZIP; no other file of the project is written). The page is cached in the app data folder. One render at a time, which a build stops (`cancelled`), as does a newer request with the same `slot`. Cached by preamble, engine, snippet and the files read. Read-only for sync | `{ base64, rev }`, a one-page PDF; `invalidInput` with `detail.reason` `"tex"` (and `hint`), `"timeout"` or `"engine"` (Tectonic); `notTrusted`; `toolMissing` |
| `buildReadPdf` | `{ projectId }`; last *successful* PDF | `{ base64, rev, document }`; `document` is null for the main document |
| `buildReadAux` | `{ projectId }`; the `.aux` files of the main document's last run (at most 4 MB), for the numbers Visual mode shows | `{ text }`, empty without one |
| `buildExportPdf` | `{ projectId, dest }` | `null` |
| `reportSave` | `{ dest, text }` (`.txt`, at most 1 MB) | `null` |
| `buildClean` | `{ projectId }` | `null` |
| `buildStandalone` | `{ projectId, source, name }`; `source` is compiled alone as `figure.tex`, always under untrusted rules | `{ base64, log }`, or `invalidInput` with `detail: { log, diagnostics }` when it does not compile |
| `synctexForward` | `{ projectId, path, line, column }` | `{ page, x, y, width, height }[]` (PDF points, top-left origin) |
| `synctexInverse` | `{ projectId, page, x, y }` | `{ path, line, column } \| null` |
| `layoutLines` | `{ projectId, path, spans: [first, last][] }`; the typeset lines of the last build that hold only output of those source lines, for drop positions | rectangles per span |
| `layoutMap` | `{ projectId }`; where the figures of the last build are. Compiles once more in `.litcius/layout` unless cached; see [layout editor](layout-editor.md) | `LayoutMap` (`src/platform/types.ts`) |
| `referenceLookupDoi` | `{ doi }`, a DOI or a doi.org link | `{ bibtex }` |

`referenceLookupDoi` is the only operation besides GitHub sync that uses the
network. It contacts only doi.org, crossref.org, datacite.org (and their
subdomains) and data.crosscite.org, over HTTPS. It fails with `invalidInput` (not
a DOI), `notFound` (no record) or `io`, with `detail.reason: "offline"` when the
service cannot be reached.

`buildRun` and `buildStandalone` fail with `notTrusted` for a project that is
neither trusted nor the user's own (created by Litcius on this computer and
holding only files Litcius wrote; see `SECURITY.md`) when `detail.reason` is:

- `"miktex"` or `"unconfined"`: the TeX installation cannot keep a document from
  reading outside its folder (always on Windows, with MiKTeX, and with TeX Live
  2026 or later);
- `"biber"`: the document needs Biber, which can run code from the document.

For a project created here that no longer qualifies, `detail.changed` names up to
five files that Litcius did not write.

`fsWriteText` compares `baseRev` again as the new file goes into place, so a
save from another program while ours was being written ends in `conflict`, not in
an overwrite. The file is swapped in one step (`renameat2`, `renamex_np`,
`ReplaceFileW`) and what it replaced is checked, then put back if it was not the
expected version. Still possible: a program rewriting the file in place through a
handle it already holds, and, on file systems without an atomic swap, a write in
the instant between check and rename. The same applies to files written by a
GitHub merge and by `snapshotRestore` (which fails with `conflict`; restoring
again keeps the newer version in its safety snapshot).

The desktop app also has the command `open_external({ url })`, outside `rpc`. It
opens http, https and mailto links in the system browser or mail program and
refuses everything else.

Events: `fsChanged { projectId, paths }` (external or own writes; the UI compares
revisions) and `buildOutput { projectId, buildId, chunk }`.

Recovery data and trust live in the app data directory (`LITCIUS_DATA_DIR`
overrides it for tests). Snapshots live there too, keyed by project.

## Updates

Both desktop applications also have `update_check()` (`{version, date, url}` or
null), `update_installable()`, `update_download({version})` with
`updateProgress {received, total}` events, `update_cancel()` and
`update_apply()`, all in `crates/shell`, outside `rpc`. Errors carry
`detail.reason`. The development server has only the `updateCheck` operation.
