# Publication snapshots and research diff

`crates/publish` (`litcius-publish`); Litcius TeX calls it as `researchSnapshots`,
`researchSnapshotCreate`, `researchSnapshot`, `researchSnapshotVerify`, `researchSnapshotRestore` and
`researchDiff` (types in `src/platform/types.ts`).

## Snapshot

```
snapshots/<name>/
  snapshot.json      files with hashes, artifacts (dependencies, method, parameters, state),
                     claims, software, warnings
  checksums.sha256   for `sha256sum -c`
  files/…            the files under their workspace paths
```

Recorded: the manuscript and supplementary folders (with PDFs and bibliography; build logs and
auxiliary files left out), papers at the root, data, metadata, pipelines, models, scripts, notebooks,
figures, tables, values, documentation, manifests, claims, the activity log and workspace settings.
Libraries and versions are those the analyses recorded; random seeds are recorded where a
configuration holds them. Nothing about the machine beyond that is recorded.

- A snapshot is never written again; an existing name is refused. Its files are ordinary files, so
  nothing stops another program from editing them; verification shows it.
- Data is copied unless `datasets: "hashOnly"` (restricted data) or a file is over
  `maxStoredBytes` (at most 256 MiB). Such files are recorded by hash only, listed in `notKept` and in
  the warnings; reproducing then needs the original bytes. Copies are not shared between snapshots.
- Stale, failed or missing artifacts do not block freezing; they are warnings in the record.
- Unsaved editor contents are not included.

Verification compares every file with the record and the checksum list, reports added files, and
compares the list with the hash written to the activity log when the snapshot was made. This detects
accidental change and most edits, but the log is an ordinary file: it is not proof against someone who
rewrites both.

Restoring writes into a new or empty folder outside the workspace, only from a snapshot without
problems, and never replaces a file. A file kept only by hash is copied from the workspace if the
workspace still has exactly those bytes, else listed as `missing`. To export a snapshot, copy its
folder.

## Reproducibility check

`analysisReproduce` (Data Analysis, which has the computation worker) verifies a snapshot, restores it
to a temporary folder, runs every recorded analysis there in dependency order and compares each output
with the snapshot:

| outcome | meaning |
| --- | --- |
| `identical` | the same bytes |
| `withinTolerance` | the same text, numbers within relative 1e-9 or absolute 1e-12 (both adjustable) |
| `different` | the text or a number differs |
| `notComparable` | a figure image differs; its content is not compared |
| `failed`, `notRun` | with the reason |

Overall: `bitwise`, `numerical`, `executed` (ran, something not comparable), `partial` (something did
not run or data was missing), `failed` (integrity or a difference), `notAttempted`. The manuscript is
not compiled, the recorded environment is not recreated (library differences are reported per output),
and custom scripts and notebooks are never run. The workspace's results are not touched; the outcome
is one line of the activity log.

## Readiness report

`researchValidate` and `analysisValidate` list errors, warnings and information: missing, stale,
failed or hand-changed artifacts, unreadable records, interrupted publications, missing files, broken
references, duplicate labels, unresolved citations, errors in the last log left beside a source,
missing provenance, method or units, claims to review, Supporting Information gaps and snapshots that
do not verify. It compiles nothing, detects no unit inconsistency beyond a missing unit, and `ready`
only means that no error was found.

## Research diff

`researchDiff` compares a snapshot with another or with the workspace now:

- `datasets`: rows and columns added or removed and changed cells of CSV files, rows compared by
  position;
- `processing`: pipeline steps by id; `parameters`: recorded method and parameters;
- `results`: values by name, with the difference when the units agree;
- `figures`, `tables`, `manuscript`, `supplementary`: changed files, with changed lines of text files
  (overlaying two figures is the viewer's job; the old file is under the snapshot's `files/`);
- `claims`, `environment` (software) and `dependencies`.

`cause` follows the dependencies upstream: `data` (a source file changed), `method` (a configuration or
recorded parameter changed), both, `environment` (neither; software differs) or `unexplained`. It
describes what changed, not whether a result is right. Content that is not stored, or no longer matches
its hash, is not compared (`lines`/`detail` are null).
