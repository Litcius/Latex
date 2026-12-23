# Change impact and claims

`crates/impact`, used by both applications (specification section 21). Tracking is deterministic:
the dependency graph, what the manuscript writes explicitly and the links the user made. Nothing
guesses which text is affected, and no scientific text is ever rewritten.

## Operations

Litcius TeX calls `research<Name>` with `projectId`; paths it sends and `buffers` keys are project
paths, and results also carry `projectFile` or `projectPath` (null outside the project). Data
Analysis calls `analysis<Name>` with `workspaceId` and workspace paths. `buffers` is
`{ path: unsaved text }`. Offsets are UTF-16 units.

| Name | Args | Result |
| --- | --- | --- |
| `Impact` | `changed?: artifactId[]`, `buffers?` | the report below |
| `Claims` | `buffers?` | `{ claims, problems }` |
| `ClaimCreate` | `path, from, to, evidence, note?, buffers?` | `{ claimId, edits }` |
| `ClaimReanchor` | `claimId, path, from, to, buffers?` | `{ claimId, edits }` |
| `ClaimRemove` | `claimId, buffers?` | `{ claimId, edits }` |
| `ClaimReview` | `claimId, stateHash, buffers?` | the claim |
| `Audit` | | `{ events }`, oldest first |

The claim operations save the record and return `edits` (`{ path, from, to, text }`) for the editor
to apply; they never write the manuscript. Until the edits are saved the claim is `unresolved`.

## Anchors

A claim is the text between two comment lines, `%litcius:begin:<claimId>` and
`%litcius:end:<claimId>`, in any `.tex` or `.ltx` file of the workspace.

Comments were chosen over a macro defined as a no-op. A macro needs a definition in every
preamble, stops compilation where the definition is missing (a journal template, a copied
paragraph) and can break in moving arguments. A comment compiles anywhere without Litcius. The
cost: tools that strip comments remove the links, which then need recovery.

So that the output does not change, a selection must begin and end at white space, may not lie in
a comment or verbatim text, and the markers are placed so that the spaces TeX sees stay the same.

A selection that is a whole `figure` or `table` environment is marked inside it, so that moving
the environment moves the link. Placement (`[htbp]`), the size options of `\includegraphics`
(`width`, `height`, `totalheight`, `scale`, `keepaspectratio`) and the width of a `subfigure` or
`minipage` are not part of a claim's text: resizing a figure does not ask for review. Cropping and
rotating do.

Moving the text with its markers, also to another file, keeps the link. The link is `unresolved`
with reason `missing`, `duplicated` or `incomplete` otherwise; `candidates` lists places where the
quoted text stands now, and `ClaimReanchor` restores it. A link is never moved by guesswork.

## Review states

Computed, never stored. The reference is the latest review, or the state when the claim was made.
`value` below means value, uncertainty and unit.

| State | When (first match) |
| --- | --- |
| `evidenceMissing` | an artifact, its file or the named value is gone |
| `evidenceConflict` | an artifact is in conflict |
| `reviewRequired` | the text changed or its link is unresolved; an artifact is stale, failed or processing; a linked value changed; or evidence without a value name has different bytes |
| `automaticallyUpdated` | files were regenerated but every linked value is the same |
| `reviewed` | nothing differs from the latest review |
| `unchanged` | nothing differs since the link was made |

Reviewing is only ever the user's action. It passes the `stateHash` the user was shown; if text or
evidence changed since, it fails with `conflict`.

## Impact report

`{ sources, artifacts, occurrences, sections, claims }`. `sources` are `changed`, or else the
artifacts that are not current plus those whose last publication changed their file; `artifacts`
adds everything downstream.

Each artifact has `state`, `reasons`, `previous: { available, contentHash | reason }`,
`contentChanged` (null if unknown; this is what "the plot changed" means) and, for value sets,
models and tests, `values`: `{ name, kind, unit?, previous?, current?, previousUncertainty?,
currentUncertainty?, changed?, difference?, relativeDifference? }`. A difference is given for two
finite numbers in the same unit; a relative one also needs a nonzero previous value of the same
sign, and is never given for p-values.

`occurrences` are `\input`, `\includegraphics`, value macros (kind `caption` inside a caption) and
`\ref`-style commands pointing at a label of the float or input table concerned, each with file,
line and section.

**Previous values** come from the copy the last publication replaced (Workspace Protocol, section
6, History; one generation by default). It is local: not in Git, gone after pruning or on another
computer. Then `previous` is `{ available: false, reason: "notKept" }` (or `unreadable`), and no
previous value or difference is invented. Claims keep the values of their last review themselves,
so their comparison does not depend on history.

## Audit record

`.litcius/audit/` gets one file per review, claim change, publication and regeneration. It is
append-oriented: Litcius only adds files. Anyone who can write the workspace can change them, so it
is not evidence against tampering.

## Limits

At most 1000 manuscript files of 4 MiB. Section numbers follow `\part` to `\subsubsection` through
`\input`; appendices and custom numbering are not reflected. Macros built by other macros are not
traced.
