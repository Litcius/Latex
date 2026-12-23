# Supporting Information

`crates/si` (`litcius-si`) writes a supplementary document from what the research workspace records.
Litcius TeX calls it as `researchSi`, `researchSiSave` and `researchSiGenerate` (types in
`src/platform/types.ts`).

## Files

All in the workspace's supplementary folder (default `supplementary/`):

| File | Owner | Content |
| --- | --- | --- |
| `si.tex` | user and generator | An ordinary LaTeX document |
| `si.json` | user | The plan: title, sections in order, chosen artifacts, bibliography |
| `si-refs.tex` | generator | `\siref{label}` with the S-numbers |

`si.tex` compiles without Litcius, from the workspace root: `pdflatex supplementary/si.tex`. Paths in
it are relative to that folder, so a project opened in a subfolder cannot compile it.

## Regions and the user's text

```latex
% litcius:si begin figures <hash of the generated body>
...generated...
% litcius:si end figures
```

- Text outside regions is never changed: the preamble (template customization), text after a region,
  and everything from `% litcius:si end-of-sections` on. Text after a region moves with it on reorder.
- A region whose body no longer matches its hash was edited. It is kept (`state: "edited"`) until the
  caller lists it in `overwrite`.
- A region no longer in the plan is removed only if it is unedited and no text follows it; otherwise
  it stays (`orphaned`).
- Unclosed or repeated regions, or a change to the file during generation, fail with `conflict` and
  change nothing.

`si.tex` and `si-refs.tex` are published as the artifacts `supporting-information` and
`supporting-information-refs`, which depend on the artifacts used. The dependency graph therefore
reports them stale when data or results change; `researchSiGenerate` updates them. It is not run
automatically.

## Facts and gaps

Sections: `experiment`, `datasets`, `processing`, `analysis`, `figures`, `tables`, `uncertainty`,
`reproducibility`, `references`. A section without `artifacts` takes every artifact of its kind, also
ones added later.

Only recorded facts are written. Procedures, equipment and conditions are read from the dataset
metadata keys `procedure`, `equipment` and `conditions`. Whatever is missing is listed in `gaps`,
with a `% To be completed` comment where a section would otherwise be silent; it is never filled in.
`userText` says that the user wrote something after the section, which the generator cannot judge.
Captions are artifact names; an artifact without a name is a gap.

## References and numbering

Sections, figures and tables are numbered S1, S2, … and carry `si:<section or artifact id>` labels.
In the manuscript:

```latex
\input{supplementary/si-refs.tex}
... Figure~\siref{si:lift-curve-figure} ...
```

The numbers are counted from the source, so floats the user adds are included if written as
`figure` or `table` environments in `si.tex` itself. `references` in the report lists `\siref` uses
without a label and figure or table labels the manuscript never uses.

## Not covered

Data listings, spectra, simulation and convergence results, research scripts, visual reordering (the
plan's order is the interface for it) and PDF export (compile the document).
