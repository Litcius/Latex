# Backend contract

One operation set, two transports. Tauri: `invoke(name, args)`. Dev server:
`POST /rpc/{name}` with a JSON body, and `GET /events` (SSE). JSON is camelCase;
args are a single object. Failures are `{ code, message, detail? }` where `code` is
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
| `projectImportZip` | `{ zipPath, parent, name }` | `ProjectInfo` |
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
| `buildRun` | `{ projectId }`; a new run cancels the previous one | `BuildResult` |
| `buildCancel` | `{ projectId }` | `null` |
| `buildReadPdf` | `{ projectId }`; last *successful* PDF | `{ base64, rev }` |
| `buildExportPdf` | `{ projectId, dest }` | `null` |
| `buildClean` | `{ projectId }` | `null` |
| `buildStandalone` | `{ projectId, source, name }`; isolated and always untrusted | `{ base64, log }` |
| `synctexForward` | `{ projectId, path, line, column }` | `{ page, x, y, width, height }[]` (PDF points, top-left origin) |
| `synctexInverse` | `{ projectId, page, x, y }` | `{ path, line, column } \| null` |

Events: `fsChanged { projectId, paths }` (external or own writes; the UI compares
revisions) and `buildOutput { projectId, buildId, chunk }`.

Recovery data and trust live in the app data directory (`LITCIUS_DATA_DIR`
overrides it for tests). Snapshots live there too, keyed by project.
