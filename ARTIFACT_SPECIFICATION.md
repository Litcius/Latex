# Litcius Artifact Specification 1.0

Part of the [Workspace Protocol](WORKSPACE_PROTOCOL.md), whose JSON, version,
path and concurrency rules apply here. Schemas: `protocol/schemas/v1/`.

## 1. Manifest

One file per artifact: `<manifests>/<artifactId>.json` (default
`results/manifests/`). The smallest useful manifest:

```json
{
  "schemaVersion": "1.0",
  "artifactId": "lift-curve-figure",
  "type": "figure",
  "path": "results/figures/lift_curve.pdf",
  "dependencies": ["wind-tunnel-dataset", "lift-regression-analysis"],
  "format": "pdf"
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `schemaVersion` | yes | `"1.0"` |
| `artifactId` | yes | Stable id: `[a-z0-9]([a-z0-9._-]{0,126}[a-z0-9_-])?`, not a device name. Lowercase only, so ids cannot collide on any file system. Never derived again from the file name after creation. |
| `type` | yes | `rawDataset`, `processedDataset`, `analysisConfiguration`, `statisticalModel`, `numericalResult`, `equation`, `figure`, `table`, `spectrum`, `supplementaryMaterial`, `manuscript`, `publicationSnapshot`. Other non-empty strings are kept and shown as unknown types. |
| `path` | yes | The artifact's one file. For a snapshot, its checksum file. |
| `dependencies` | no (`[]`) | Ids of the artifacts used, without duplicates. |
| `name`, `format`, `unit` | no | Human-readable name, format, unit. |
| `contentHash` | no | `sha256:` and 64 lowercase hex digits of the file's bytes. |
| `createdAt`, `modifiedAt` | no | RFC 3339. Informational; never used to decide staleness. |
| `validation` | no | `{"status": "passed"\|"warning"\|"failed", "messages": [..]}` |
| `provenance` | no | Free references (paths, ids, DOIs, URLs). |
| `frozen` | no | The user's decision that it must not be regenerated. |
| `generation` | no | See below. |

`generation`: `generationId`, `generator` (`name` required, `version`),
`generatedAt`, `inputs` (id to the content hash **as used**), `configuration`
(object: parameters, plot settings, library versions, seeds), `members` (ids
published together, itself included). All optional. A generation with a
`generationId` or `generator` describes a generated file. One with only `inputs`
records what a hand-written file (such as a manuscript) was last checked against.

Numbers come as two artifacts: `x.values.json` (`numericalResult`) and `x.tex`
depending on it, published in one generation.

## 2. Dependencies

`.litcius/dependencies.json` holds only edges no manifest records, for example
that a manuscript uses a figure:

```json
{"schemaVersion": "1.0",
 "edges": [{"dependency": "lift-curve-figure", "dependent": "manuscript"}]}
```

The graph is derived every time: an edge from each id in a manifest's
`dependencies` to that artifact, plus the declared edges. Ids without a manifest
are **missing nodes**. A cycle is an error and is reported as the chain of ids.
Regeneration order is a topological order of the affected artifacts,
dependencies first, ties broken by id.

## 3. Change detection

Compare content hashes. An implementation may cache hashes by size and
modification time only as an optimisation, and only for a file whose
modification time was already more than 3 s old when hashed (so a second edit in
the same time-stamp tick cannot hide). On POSIX the key also holds inode and
change time; on Windows the creation time. There, an edit in place that keeps
size and restores the modification time can go unnoticed by a cache; hashing
for commit and recovery never uses one.

## 4. States

States are computed, never stored. `inputs` below means the manifest's
`dependencies` plus declared edges. Evaluate in dependency order; the first
matching row wins.

| State | Condition |
| --- | --- |
| `processing` | `runs/<id>.lock` is held, or an in-progress journal lists the artifact. |
| `missing` | The file does not exist. |
| `conflict` | Any of: in a dependency cycle; another artifact has the same folded path; a misnamed second manifest claims the id; the path cannot be resolved or read; an interrupted journal lists it; a member of its generation is absent, or has another `generationId` and an earlier `generatedAt`; the file differs from `contentHash` and the artifact is generated or frozen. |
| `frozen` | `frozen` is true. |
| `failed` | A failure record exists and all its `inputs` equal the current hashes. |
| `stale` | An input has no manifest; an input is `stale`, `missing`, `failed`, `conflict` or `processing`; an input's hash differs from the recorded one; or a recorded input is no longer listed. |
| `unknown` | There are inputs and one has no recorded hash, or is `unknown`, or `contentHash` is absent. |
| `current` | Otherwise. |

A source file (not generated, no inputs) whose hash differs from `contentHash`
stays `current`, with a note; its dependents become stale through their recorded
inputs. `unknown` extends the states of the master specification: without
recorded inputs neither "current" nor "stale" would be true.

A hand-written file such as a manuscript can have inputs (declared edges) and
no `generation.inputs`: nothing records what its author checked it against, so
it is `unknown`, not `current`, until an application records the input hashes at
the user's request.

Regeneration considers `stale`, `failed` and `missing` artifacts that have
inputs. It never silently replaces `conflict` or `frozen` ones. The previous
successful files stay in place until a new generation commits.

## 5. Numeric values

`*.values.json` (schema `values`):

```json
{"schemaVersion": "1.0", "values": [
  {"name": "LiftCurveSlope", "value": "0.1040", "unit": "deg^-1",
   "uncertainty": "2.1e-04", "sampleCount": 21, "description": "…"}]}
```

* `value`: a decimal **string**
  `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]{1,4})?`, at most 100 characters.
  All digits, including trailing zeros, are kept. Rounding is the producer's job.
* `uncertainty`: the same without a sign. `unit`: at most 200 characters.
  `sampleCount`: a non-negative integer.
* `name`: 1 to 64 ASCII letters, not starting with `end`, not in the reserved
  list (the `not.enum` of the schema).

Macros: `\Name`, plus `\NameUnit`, `\NameUncertainty`, `\NameCount` for the
fields present. All macro names must be distinct within a set and across every
value set of the workspace. The list of reserved names is not exhaustive:
`\newcommand` rejects any other name already defined.

## 6. LaTeX macro file

UTF-8, LF, exactly:

```latex
% Generated from numeric values. Edits will be lost.
\ifcsname litcius@values@KEY\endcsname\else
\expandafter\def\csname litcius@values@KEY\endcsname{}%
\newcommand{\LiftCurveSlope}{0.1040}
\fi
```

`KEY` is the first 16 hex digits of SHA-256 of the workspace-relative path of
this macro file itself, the `.tex` file (for example of
`results/values/aerodynamics.tex`, not of the `.values.json`). One `\newcommand` line per macro, in set order, each value followed by its
unit, uncertainty and count. It needs no package and no Litcius software.

**Re-input.** A second `\input` of the same file does nothing. A macro already
defined by anything else stops compilation with "already defined", on purpose.
Input it once, normally in the preamble; definitions made inside a group are
local to it.

**Numbers.** Plain digits for a non-negative number without exponent. Negative:
`\ensuremath{-0.5}`. With exponent: `\ensuremath{-1.6\times 10^{-19}}`
(mantissa as written; exponent without `+` or leading zeros, zero as `0`).

**Text escaping** (units):

| Input | Output |
| --- | --- |
| `\` | `\textbackslash{}` |
| `{ } $ & # _ %` | preceded by `\` |
| `^` `~` | `\textasciicircum{}` `\textasciitilde{}` |
| `<` `>` `\|` `"` | `\textless{}` `\textgreater{}` `\textbar{}` `\textquotedblright{}` |
| `-` after `-` | `{}-` |
| `°` | `\textdegree{}` |
| `µ` `μ` / `Ω` `Ω` | `\ensuremath{\mu}` / `\ensuremath{\Omega}` |
| `·` `×` `±` `−` | `\textperiodcentered{}` `\texttimes{}` `\textpm{}` `\textminus{}` |
| `²` `³` | `\textsuperscript{2}` `\textsuperscript{3}` |
| control character | space |

In a unit, `^` followed by `N`, `-N`, `{N}` or `{-N}` (digits `N`) becomes
`\textsuperscript{N}`, the minus as `\textminus{}`. Other characters pass
through; Hangul and other scripts need a Unicode engine or suitable packages.
Unit macros are for text mode.

**Paths.** `\input` and `\includegraphics` paths are relative to the folder
LaTeX runs in. Run it from the workspace root and write
`\input{results/values/aerodynamics.tex}`. With `openin_any=p` (which Litcius
TeX sets) paths containing `..` are refused, so a manuscript compiled inside
`manuscript/` cannot reach `../results/`; either compile from the root or set
the `directories` of `values`, `tables` and `figures` below the manuscript
folder.

## 7. Datasets

A processed dataset written by a Litcius producer is **canonical CSV**: UTF-8
without BOM; LF; comma; one header line; final newline; rows and columns in
table order. A cell is quoted (`"`, doubled inside) if it is empty text, has
leading or trailing white space, or contains `,`, `"`, CR or LF. A missing value
is an empty unquoted field (in a one-column table it is written `""`, which
reads back as empty text). Booleans are `true`/`false`. Unchanged cells keep
their source text; computed numbers use the shortest form that reads back as the
same binary double (`2.0`, `1e-07`, `inf`). The same source bytes, import
options and pipeline give the same file
([worker protocol](docs/architecture/worker-protocol.md), section 6, which also
states the platform limits of this). Cells are not protected against spreadsheet
formula injection. A raw dataset is any file, kept byte for byte.

Units and descriptions are not in the CSV. They are in
`<metadata>/<dataset file stem>.json` (schema `metadata`):

```json
{"schemaVersion": "1.0", "description": "…",
 "columns": {"cl": {"unit": "1", "description": "…", "uncertainty": {"column": "cl_err"}},
             "alpha": {"unit": "deg", "uncertainty": {"constant": "0.05"}}}}
```

`unit` is at most 200 characters, a `description` at most 4000. `uncertainty` is
a standard uncertainty in the column's unit: a non-negative decimal string or
the name of another column. Other keys are kept.

## 8. Pipelines

`<pipelines>/*.json` is a processing pipeline, schema `pipeline`:
`{"schemaVersion": "1.0", "steps": [{"op": "filter", "where": "alpha <= 6"}]}`.
The operations, their parameters and the expression language are those of the
[worker protocol](docs/architecture/worker-protocol.md), section 7. Unlike other
documents, a pipeline must not carry unknown fields and its version is exactly
`"1.0"`: a step parameter that is silently ignored would change results. A
pipeline is data; reading it never runs anything.
