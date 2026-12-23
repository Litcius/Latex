# Litcius Workspace Protocol 1.0

A research workspace is an ordinary folder that several applications read and
write. The file system is the source of truth; there is no database and no
service. This document and [ARTIFACT_SPECIFICATION.md](ARTIFACT_SPECIFICATION.md)
are normative. Schemas (JSON Schema 2020-12) are in `protocol/schemas/v1/`,
examples in `protocol/fixtures/`, and the reference implementation in
`crates/workspace`. "Must" marks a requirement.

## 1. Layout

```
<root>/
├── data/{raw,processed,metadata}/
├── analysis/{pipelines,models,scripts,notebooks}/
├── results/{figures,tables,values,manifests}/
├── manuscript/  supplementary/  snapshots/  documentation/
└── .litcius/
    ├── workspace.json        configuration            (schema: workspace)
    ├── dependencies.json     user-declared edges      (schema: dependencies)
    ├── settings.json         preferences              (schema: settings)
    ├── claims/<claimId>.json  claim-to-evidence links (schema: claim)
    ├── audit/<eventId>.json   reviews and publications (schema: audit-event)
    ├── .gitignore            excludes the entries below
    ├── lock                  workspace write lock
    ├── journal/<txid>.json   publications in flight
    ├── staging/<txid>/       alive, new/<i>, old/<i>
    ├── runs/<id>.lock        an artifact is being generated
    ├── runs/<id>.failure.json
    └── history/<txid>/       record.json, old/<i>
```

`lock`, `journal/`, `staging/`, `runs/` and `history/` are local state. They
must not be committed to Git and should be excluded from folder sync.

Opening a folder must not create or change anything. A folder without
`.litcius/workspace.json` opens with the default layout and is read-only until
the user explicitly initializes it. Initializing writes `workspace.json` and
`.gitignore` only; it moves nothing.

`workspace.json` may set `name` and `directories`, an object with the keys
`rawData`, `processedData`, `metadata`, `pipelines`, `models`, `scripts`,
`notebooks`, `figures`, `tables`, `values`, `manifests`, `manuscript`,
`supplementary`, `snapshots`, `documentation`. Absent keys take the defaults
above. A value is a relative path or `"."` (the root). Only `manifests` changes
where the protocol itself reads and writes; the others tell applications where
to put files.

## 2. JSON documents

* UTF-8. Readers accept a leading BOM. Writers emit none.
* **Canonical form** (writers must use it): object keys sorted by Unicode code
  point at every level, two-space indentation, `": "` after keys, one item per
  line, empty containers as `{}` and `[]`, non-ASCII characters unescaped, LF,
  one final newline. In Python:
  `json.dumps(doc, sort_keys=True, indent=2, ensure_ascii=False) + "\n"`.
* Objects must not repeat a key.
  The spelling of floating-point numbers is not part of the canonical form.
* **Unknown fields must survive** a read-modify-write at every object level
  that this protocol defines. Integers within 64 bits and IEEE double values are
  preserved; use strings for anything more precise.
* An optional field is omitted when unknown. `null` is not allowed for a
  defined field. Readers report absence as unknown and never invent a value.
* Limits, applied to untrusted input before use: manifests and failure records
  1 MiB, other metadata 4 MiB, nesting depth 64, 10,000 manifests, 10,000
  values in a set. Only regular files are read.
* No document may hold credentials. A *protocol key* (one that the protocol or a
  producer chooses) that equals, ignoring ASCII case, `_` and `-`, one of
  `password`, `passwd`, `secret`, `clientsecret`, `token`, `accesstoken`,
  `refreshtoken`, `apikey`, `privatekey`, `credentials` is invalid at any depth.
  The one exception is a key that is data: the keys of the `columns` object of a
  dataset metadata file are the user's column names, and any name is allowed
  there (what is stored under it is checked). Elsewhere, producers must not use
  names from the data as object keys; write lists such as
  `[{"column": "token", "unit": "s"}]`. A pipeline needs no rule: its schema
  allows no other keys, and column names appear only as values.

Other documents in the layout:

| Files | Schema | Notes |
| --- | --- | --- |
| `data/metadata/*.json` | `metadata` | Artifact Specification, section 7 |
| `analysis/pipelines/*.json` | `pipeline` | Artifact Specification, section 8 |
| `*.values.json` | `values` | Artifact Specification, section 5 |

## 3. Versions and migration

Every document has `schemaVersion`, a string `"major.minor"`. This is 1.0.

* Same major, newer minor: read and write normally, keeping unknown fields.
* Newer major: the document is **read-only**. Read it if the fields you need are
  understandable; never write over it, even if your in-memory copy claims 1.x.
  A newer `workspace.json` makes the whole workspace read-only.
* Older major: pass through the migration entry point (`migrate`), which applies
  one step per major version and then validates. 1.0 is the first version, so no
  step exists and an older major is rejected as unsupported.

## 4. Paths

Paths in documents are relative to the root, use `/`, and are 1 to 1024
characters. Each component must:

* be non-empty, not `.` or `..`, at most 255 UTF-8 bytes;
* contain no control character and none of `\ < > : " | ? *`;
* not end with a dot or a space;
* not have a stem (text before the first dot, trailing spaces removed,
  lowercased) equal to a Windows device name: `con prn aux nul conin$ conout$
  com1`–`com9 lpt1`–`lpt9`, including the superscript digits `¹²³`.

Artifact paths and configured directories must not contain a component `.git` or
`.litcius` (compared as below).

**Names and Unicode.** Define `fold(s) = NFC(lowercase(NFC(s)))`. Writers create
names in NFC. A reader looks each component up in its directory by `fold`: a
single entry that equals the requested name after NFC is used (so an NFD file is
found by an NFC path); a single entry that differs only in case, or several
entries with the same fold, is an error.

**Containment.** Resolve component by component. A symbolic link or junction is
followed only if its target exists, is inside the canonical root and is outside
`.git` and `.litcius`. A file about to be written must not itself be a link.
`.litcius` and everything under it must not be a link.

## 5. Concurrency

Locks are OS advisory locks on whole files, released when the process dies:
`flock` on Linux and macOS (Python `fcntl.flock`, not `lockf`), `LockFileEx` on
Windows (`msvcrt.locking` on byte 0 conflicts with it, as required). Lock files
are empty, created on demand and never deleted while in use. Stale lock files
mean nothing; only a held lock does.

Every write to a manifest, `dependencies.json`, `settings.json` or
`workspace.json` is:

1. take `.litcius/lock` exclusively (give up with "busy" after about 10 s);
2. compare the file's current revision, `sha256` of its bytes, with the revision
   the caller read earlier (or require that the file does not exist);
3. on mismatch, report a **conflict** and change nothing;
4. write a temporary file `.litcius-tmp-*` in the same directory, flush it to
   disk, rename it over the target, and flush the directory (POSIX).

Readers need no lock. On Windows, rename and open can fail briefly while a
scanner or sync client holds a file; retry for about 2 s.

Locks do not work across computers, and unreliably on network shares. Sync
clients may produce copies such as `x (conflicted copy).json`: a manifest whose
file name is not `<artifactId>.json` is reported, not loaded, and the artifact it
names is in conflict.

## 6. Publishing a generation

A *generation* is a set of output files and their manifests that must change
together (for example numbers, table and figure from one analysis run). Its id,
`<txid>`, must be a valid artifact id that sorts by creation time; the reference
uses 24 hex digits of Unix nanoseconds, `-`, process id, `-`, counter.

**Begin.** For each artifact take `runs/<id>.lock` without waiting long (it marks
the artifact *processing*). Record the manifest's revision and the content hash
of every dependency that is not itself part of the set; all must exist. Then,
holding the workspace lock, create `staging/<txid>/new/` and take an exclusive
lock on `staging/<txid>/alive`.

**Produce.** Write output `i` (0-based, in set order) to `staging/<txid>/new/<i>`.
Nothing visible changes. To abort after an error, write
`runs/<id>.failure.json` as `{"message", "at", "inputs": {id: hash}}` and delete
the staging folder.

**Commit**, holding the workspace lock:

1. Run recovery (section 7). If any journal remains, stop.
2. Validate. Every output is staged; `*.values.json` outputs satisfy their
   schema and define no macro that another value set defines; manifest
   revisions and input hashes are unchanged; no output path is used by an
   artifact outside the set or lies in the manifests folder; no dependency cycle
   includes a member; no previous manifest is frozen. An existing target file
   may be replaced only if the previous manifest has the same path, its
   `contentHash` equals the file's current hash and its `generation` has a
   `generationId` or `generator`. An application may override this last rule at
   the user's explicit request, never for a `rawDataset`.
3. Complete the manifests (`contentHash`, `generation.generationId`,
   `generatedAt`, `inputs`, `members`, `createdAt`, `modifiedAt`) and write the
   manifest for member `i` of `n` to `new/<n+i>`.
4. Copy each target that exists to `old/<i>`, flush, and check its hash.
5. Atomically write `journal/<txid>.json`:
   ```json
   {"schemaVersion": "1.0", "state": "prepared", "host": "<host token>",
    "artifacts": ["id0"],
    "entries": [{"path": "…", "newHash": "sha256:…", "oldHash": "sha256:…"}]}
   ```
   Entries are the outputs in set order, then their manifests in the same order.
   `oldHash` is omitted for a file that did not exist. The host token is the
   first 16 hex digits of SHA-256 of the computer name (`gethostname` on POSIX,
   `COMPUTERNAME` on Windows).
6. For each entry: check the target still has `oldHash`; copy `new/<i>` to
   `.litcius-tmp-<txid>-<i>` beside it, keep the replaced file's permissions,
   flush, rename over the target, flush the directory. Staged files are copied,
   not moved.
7. Atomically rewrite the journal with `"state": "committed"`. **This is the
   commit point.**
8. Delete `runs/<id>.failure.json` for the members. If `old/` exists, write the
   journal to `history/<txid>/record.json` and rename `old/` to
   `history/<txid>/old/`. Delete the journal, then the staging folder.

If step 6 or 7 fails in a running process, first rewrite the journal with
`"state": "prepared"` (the failed step 7 may have reached the disk), then roll
back immediately. If the journal cannot be rewritten, touch nothing. If the
rollback fails, leave the journal.

**History.** Keep, per artifact, the newest `historyLimit` (default and minimum
1) histories in which its output had an `oldHash`; delete history folders that
no artifact needs. Failed runs never touch history or published files.

## 7. Recovery

Holding the workspace lock, for each `journal/<txid>.json` in name order:

* Unreadable, newer major, or `host` differs from this computer: leave it and
  report it. The user may force recovery of a foreign journal.
* `state` `committed`: finish step 8.
* Otherwise roll back. Journals are untrusted: every `path` must pass section 4
  and must not be in `.git` or `.litcius`. First check **all** entries, then
  change any: delete the leftover temporary file; if the target's hash (or
  absence) equals `oldHash`, nothing to do; if it equals `newHash` (or the
  target is gone), it must be restored from `old/<i>`, whose hash must be
  `oldHash`, or deleted if there was none; any other content means someone
  changed it, so report "blocked" and change nothing at all. After restoring,
  delete the journal, then the staging folder.

Finally delete staging folders that have no journal and whose `alive` file is
not locked. Recovery is idempotent; interrupting it is safe.

Applications should offer recovery when they open a workspace that has a
journal, and every commit runs it.

## 8. Reading consistently

While any journal exists, outputs may be part old and part new. A reader of
several outputs (including a LaTeX build) must check that there is no journal
before reading, and again afterwards. A journal whose `staging/<txid>/alive` is
locked is in progress; otherwise it was interrupted. Because a sync client can
deliver only part of a generation, readers also check content hashes and
generation membership (ARTIFACT_SPECIFICATION.md, section 4).

## 9. Security

A workspace from someone else is untrusted data. Implementations must apply the
limits of section 2 and the rules of section 4 to every path, including those in
journals, must never execute anything found in a workspace because of this
protocol (running a script or pipeline needs separate, explicit user
authorization), and must not describe these checks as a sandbox. A malicious
process changing links concurrently with these checks is out of scope.

## 10. Git and synced folders

Hashes are of exact bytes. Line-ending conversion changes them, so a workspace
under Git should have a `.gitattributes` containing `* -text` (or at least mark
data, results and manifests that way). One manifest per artifact keeps merges
local; a manifest with merge markers is reported and its artifact is in
conflict.

## 11. Claims and the audit record

A claim links manuscript text to evidence. In the text it is the span between the comment lines
`%litcius:begin:<claimId>` and `%litcius:end:<claimId>`, each the comment of its line. Its record,
`claims/<claimId>.json`:

* `claimId` (an artifact-id form), `createdAt`, `note?`
* `evidence`: 1 to 50 of `{artifactId, valueName?}`; `valueName` names a value of a value set
* `anchor`: `{path, quote}`; where the text was, and the text with comments removed and white
  space collapsed (at most 4000 characters)
* `baseline`: a *snapshot* when the link was made: `{text?, evidence: [{artifactId, valueName?,
  contentHash?, value?, uncertainty?, unit?}]}`; `text` is the SHA-256 of the whole collapsed text,
  without what is only layout: the optional arguments of `figure`, `table`, `subfigure` and
  `minipage` (and the width of the latter two) and the `width`, `height`, `totalheight`, `scale`
  and `keepaspectratio` options of `\includegraphics`

An audit event, `audit/<eventId>.json`, has `eventId`, `at`, `kind` (`review`, `publication`,
`regeneration`, `claimCreated`, `claimReanchored`, `claimRemoved`; others are kept), `claimId?`,
`reviewed?` (the snapshot the user confirmed) and `artifacts?` (`{artifactId, before?, after?}`).
The review state of a claim is computed from the latest `review` event by `at`, else the baseline.

**Merging.** These files are meant to be committed. Each claim and each event is its own file and
events are never rewritten, so work from two branches merges by taking both sets of files; two
reviews of one claim both remain and the later counts. Two edits of the same claim record conflict
like any file, and a file with conflict markers is reported and not read. The record is
append-oriented, not tamper-proof.
