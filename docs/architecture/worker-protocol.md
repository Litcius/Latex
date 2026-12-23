# Computation worker protocol 1.0

The contract between the Data Analysis host and the Python worker (`worker/`, package
`litcius_worker`). The configuration schemas are `pipeline.schema.json` and `plot.schema.json` in
`worker/litcius_worker/`. Within major version 1, methods and fields are only added; the host should
use `methods` from the handshake and ignore unknown result fields.

The worker is a separate process, **not a sandbox**. It runs with the user's rights and reads and
writes whatever absolute paths the host sends. It opens no network connection and runs no code from
data files, pipelines or expressions. Running the user's own Python code is not supported.

## 1. Process and transport

* Start: `python -m litcius_worker` (the package on `PYTHONPATH` or installed). No arguments.
* Requests on stdin, messages on stdout: one JSON object per line, UTF-8, LF.
* stdout carries protocol lines only. The worker keeps a private copy of fd 1 and points fd 1 at
  stderr, so library and native output goes to stderr. The host must drain stderr.
* Nothing is sent before the first request, except when a required package cannot be imported:
  `{"event":"fatal","error":{"code":"runtime.missing_dependency","message":"…"}}`, exit status 3.
  A missing interpreter or a crash is the host's to detect (spawn failure, closed pipe, exit status).
* A request line is at most 4 MiB.
* Start-up takes about 2 s on the development machine (SciPy and Matplotlib are loaded before the
  first request is read). The first start of an installation can take much longer while Matplotlib
  builds its font cache.

## 2. Messages

```
request   {"id": "7", "method": "dataset.page", "params": {…}}
response  {"id": "7", "result": {…}}
error     {"id": "7", "error": {"code": "…", "message": "…", "details": {…}}}
progress  {"event": "progress", "id": "7", "stage": "evaluate", "done": 2048, "total": 100000}
```

`id` is a string of 1 to 128 characters chosen by the host; `params` defaults to `{}`. A line that
cannot be attributed to a request is answered with `"id": null`. `details`, `done` and `total` are
optional. Progress is at most about ten lines per second and request; `done` and `total` refer to the
current stage, not the whole request.

**Numbers.** `NaN` and `Infinity` never appear bare. A non-finite number in any result is
`{"$float": "NaN" | "Infinity" | "-Infinity"}`. Requests containing bare `NaN` or `Infinity` are
rejected. Table cells are always JSON **strings** (canonical text) or `null` for missing.
Host languages should treat integers beyond 2^53 in cells as text.

**Order.** `handshake`, `ping`, `cancel` and `shutdown` are answered immediately. All other requests
run one at a time in arrival order (at most 100 queued or running), so responses to the immediate
methods can overtake them.

## 3. Life cycle

| Method | Params | Result |
| --- | --- | --- |
| `handshake` | `protocol: {major, minor}` | `protocol`, `worker: {name, version}`, `libraries`, `methods` |
| `ping` | | `{}` |
| `cancel` | `requestId` | `found` (false if unknown or already finished) |
| `shutdown` | | `{}`, then exit status 0 |

`handshake` must come first (`protocol.handshake_required`). A different major version is refused
(`protocol.version`); the minor is informative. Unknown params of a method are currently ignored
except where an object is validated (import options, pipeline, weights).

**Cancellation** is cooperative: the cancelled request answers with code `cancelled`, leaves no
output file and adds no dataset. It is checked every few thousand rows. Single library calls
(reading a JSON document, sorting, a matrix decomposition, loading an XLSX shared-string table) are
not interruptible. A host that gets no answer within a few seconds should kill the process.

**Exit.** Closing stdin cancels running work and exits without answering it. The worker holds no
state on disk: after a crash or kill, restart it and rebuild datasets from their source files and
configurations. A kill during a write can leave a `.litcius-tmp-*` file beside the output, never a
partial output file.

## 4. Import

`import.preview {path, options?, rows? (default 20, max 100)}` returns `sha256`, `size`,
`options` (effective), `issues`, `needsDecision`, `rows` (total), `columns`, `preview`,
`suggestedUnits`, and `sheets` for XLSX.

`dataset.open {path, options?, expectedHash?, metadata?, acceptProposals?}` returns the dataset
information (section 5) plus `sha256`, `issues`, `record`.

Detection only proposes. Every issue is `{code, severity: "info"|"warning"|"ambiguity", message,
option?, candidates?, column?, count?, lines?}`. `dataset.open` fails with `import.ambiguous`
(details `issues`, `proposedOptions`) while an ambiguity concerns an option the caller did not state;
stating it (for example passing back the preview's `options`) or `acceptProposals: true` settles it.
A mostly numeric column is settled only by `columnTypes`.

| Option | Values |
| --- | --- |
| `format` | `delimited`, `xlsx`, `json` |
| `encoding` | `utf-8`, `utf-8-sig`, `utf-16`, `utf-16-le`, `utf-16-be`, `cp949`, `cp1252`, `latin-1` |
| `delimiter` | one character, or `whitespace` |
| `quote` | `"`, `'`, or `""` for none |
| `decimal` | `.` or `,` |
| `header`, `unitsRow` | boolean |
| `skipLines`, `commentPrefix` | lines to skip at the start; prefix of comment lines |
| `missingValues` | list of tokens; default `"" NA N/A NaN nan NULL null` |
| `columnTypes` | `[{"index": 0, "type": "number"\|"integer"\|"boolean"\|"text"}]` |
| `badRows` | `error` (default) or `exclude`; wrong field count |
| `badValues` | `error` (default) or `missing`; value not of the column's type |
| `sheet` | XLSX sheet name (default the first) |

* Excluded rows, blank lines and values turned into missing are listed in `issues`.
* Row numbers (`row` in pages and reports) count data records from 1 after header, units, blank and
  excluded rows. Issue `lines` are file line numbers (sheet rows for XLSX).
* Numbers keep their source digits; only the decimal comma, a leading `+`, the exponent letter
  (`D`, `E` to `e`), `.5` and `5.` are normalised. Digits with a leading zero stay text. `inf` is a
  number; `-999` and similar are reported, not treated as missing. Dates stay text.
* XLSX: saved formula results only. Formulas without one and error cells are ambiguities. Macros and
  external links are not followed. DTD or entity declarations and UTF-16 parts are refused.
* JSON: an array of flat objects, or an object of equal-length arrays.
* Not supported: MAT, HDF5, Parquet, NumPy and pickle files (`import.unsupported` or `import.binary`).
* Limits: 256 MiB per file; 2,000 columns; 32,768 characters per cell; XLSX 2,000 parts and 1 GiB
  unpacked. A table of up to 1,000,000 rows and 2,000,000 cells opens as is; larger ones up to
  10,000,000 cells only after the user agreed (below). 64 open datasets with 6,000,000 cells together,
  30,000,000 while one of them is large (derived and residual datasets count, so close what is not
  needed). Nothing is ever truncated or sampled. See section 13 for memory.
* A units row is recognised when every field of the second row is empty, `-`, `%`, bracketed or a unit,
  and at least one stands over numbers. A single character, and a symbol without a conversion (`V`,
  `A`, `W`, `\u03a9` and their prefixed forms), counts as a unit only over a numeric column.

### Large tables

`import.preview` and `dataset.open` take `acceptCells` (integer, beside `options`): the number of cells
the user agreed to open. A table over the normal limit without a large enough value fails with
`limit.table`, after the whole file was counted, and `details` `{rows, columns, cells, maxRows,
maxColumns, maxCells, hardMaxCells, confirmable, estimatedMemoryBytes, availableMemoryBytes,
totalMemoryBytes}`. The host shows these and repeats the request with `acceptCells: cells` only if the
user says so, and sends it on every later open of that data. `confirmable` is false above
`hardMaxCells`. A `limit.table` without `confirmable` is a different limit (a pipeline result, too many
columns). Pipelines and analyses of a confirmed table need no parameter.

`estimatedMemoryBytes` is 150 MB plus 280 bytes a cell, the peak of a regression as measured with
numbers only; it is an estimate. `availableMemoryBytes` is null on macOS, and either may be null.

### Failed requests

A request that fails, is cancelled or runs out of memory (`limit.memory`) leaves no dataset and no
output file behind, and the worker accepts further requests. An operating system that ends the process
instead (Linux's out-of-memory killer) gives the worker no chance to say so: the host reports that.

## 5. Datasets and metadata

Dataset information: `datasetId`, `rows`, `columns: [{name, type, unit?, description?,
uncertainty?}]`, `description?`, `metadata`, `lineage` (source hash and import options, the
pipelines applied, merged inputs).

| Method | Params | Result |
| --- | --- | --- |
| `dataset.info` | `datasetId` | dataset information |
| `dataset.setMetadata` | `datasetId, metadata` | dataset information |
| `dataset.page` | `datasetId, offset?, limit? (1-1000), columns?` | `offset, total, columns, rows: [{row, cells}]` |
| `dataset.reportRows` | `datasetId, step, category, reason, offset?` | `offset, total, ranges` |
| `dataset.write` | `datasetId, path` | `sha256, size, rows, format` |
| `dataset.close` | `datasetId` | `{}` |

A page may hold fewer rows than asked (100,000 cells or about 4 million characters); use `total`.

`metadata` has the shape of `data/metadata/*.json`:

```json
{"schemaVersion": "1.0", "description": "…",
 "columns": {"cl": {"unit": "1", "description": "…", "uncertainty": {"column": "cl_err"}},
             "alpha": {"unit": "deg", "uncertainty": {"constant": "0.05"}}}}
```

Other top-level keys are kept. Uncertainty is a standard uncertainty in the column's unit.

## 6. Canonical table format and hashes

`dataset.write`, `pipeline.run` with `outputPath`, and `outputHash` use: UTF-8 without BOM; LF;
comma; one header line; final newline; rows and columns in table order. A cell is quoted (`"`,
doubled inside) if it is empty text, has leading or trailing white space, or contains `,`, `"`, CR
or LF. Missing is an empty unquoted field (a single text column writes `""` for missing, which reads
back as empty). Booleans are `true`/`false`. Unchanged cells keep their source text; computed numbers
use the shortest round-trip form of the binary double (Python `repr`: `2.0`, `1e-07`, `inf`). Cells
are not escaped against spreadsheet formula injection. Units are not in the CSV; store `metadata`.

Output files must not exist (`file.exists`); the worker never overwrites. For publication the host
passes a staging path (Workspace Protocol, section 6) and writes the manifests itself.

**Determinism.** The same source bytes, import options and pipeline give the same bytes. Sums,
means, variances, quantiles, interpolation, scaling and unit conversion use 60-digit decimal
arithmetic; `+ - * / %` and `sqrt` are IEEE; `exp`, `ln`, `log10` and `**` use Python's decimal
module. **Exception:** `sin cos tan asin acos atan atan2` use the platform's C library, rounded to 15
digits; a difference between platforms is unlikely but possible, and such a run reports
`platformSensitive: true`. Identity across operating systems is by design; it has only been run on
Linux x86-64.

## 7. Pipelines

| Method | Params | Result |
| --- | --- | --- |
| `pipeline.schema` | | `schema` |
| `pipeline.validate` | `pipeline` | `valid: true` or `pipeline.invalid` / `expression.invalid` |
| `pipeline.run` | `datasetId, pipeline, inputs? {name: datasetId}, outputPath?` | dataset information of a **new** dataset, `steps`, `outputHash`, `platformSensitive`, `record`, `written?` |

```json
{"schemaVersion": "1.0", "steps": [
  {"op": "filter", "where": "alpha <= 6", "id": "scope"},
  {"op": "derive", "name": "alpha_rad", "expression": "radians(alpha)", "unit": "rad"},
  {"op": "missing", "strategy": "drop_rows", "columns": ["cl"], "enabled": false}]}
```

Every step has `op`, optionally `id` and `enabled`. Order is list order.

| `op` | Parameters | Notes |
| --- | --- | --- |
| `filter` | `where`, `onMissing: error\|keep\|remove` | Undefined condition is an error by default |
| `sort` | `by: [{column, descending?}]`, `missing: first\|last` | Stable; text by code point |
| `select` / `rename` | `columns` / `columns: [{from, to}]` | |
| `derive` | `name, expression, unit?, description?, replace?` | No uncertainty propagation (warned) |
| `missing` | `strategy: drop_rows\|fill_value\|fill_mean\|fill_median\|forward_fill\|interpolate`, `columns?, value?, x?` | Filled rows are reported |
| `duplicates` | `action: flag\|remove`, `columns?, keep: first\|last, flagColumn?` | Numbers compare by value |
| `convert_unit` | `column, to, from?, as?` | An unknown unit lists the known ones |
| `normalize` | `column, method: minmax\|zscore\|max_abs, ddof?, as?` | Shift and scale are reported |
| `aggregate` | `by`, `aggregations: [{column, function, as}]` | `count sum mean median min max std var`; std and var use ddof 1; missing values are skipped and counted |
| `merge` | `input, on: [{left, right}], how: inner\|left` | Missing keys never match |
| `resample` | `x, columns`, and `at: [...]` or `grid: {start, stop, count}` | Linear, no extrapolation |
| `outliers` | `column, method: iqr\|zscore\|mad, threshold?, flagColumn?` | Adds a boolean column; removes nothing |

`steps[i]`: `index, op, id?, enabled, rowsIn, rowsOut, removed, flagged, filled, warnings, groups?`.
`removed`, `flagged` and `filled` map a reason (or column) to `{count, ranges, truncated}`; `ranges`
are inclusive `[first, last]` pairs of row numbers, at most 1,000 here, all of them through
`dataset.reportRows`. Row numbers are those of the source data and survive filtering and sorting.
`aggregate` and `resample` renumber from 1; `groups` lists each group's members (first 1,000 groups).
A step error carries `details.step` and `details.op`.

**Expressions** are parsed by the worker and never evaluated as Python. Column names (backticks for
names with spaces or symbols: `` `lift (N)` ``), numbers, quoted text, `true false pi e`,
`+ - * / % **`, `== != < <= > >=`, `and or not`, parentheses, and `abs sqrt exp ln log10 sin cos tan
asin acos atan atan2 radians degrees floor ceil round min max ismissing where(condition, a, b)`.
Limits: 2,000 characters, 200 nodes, depth 32, at most 32 operators in one unparenthesised chain,
50,000,000 node evaluations. Arithmetic is in doubles. Missing propagates (`and`/`or` follow
three-valued logic). Division by zero, domain errors, overflow, underflow to zero and results that are
not a number give missing for that row. Each reason appears in the step's `flagged` as
`error: <reason>` with `count` and `ranges`, and as an `expression.row_error` warning with `count`.
The dataset is still returned, even if every row failed; hosts must show these counts. `filter`
rows with such an error are "undefined" and follow `onMissing` (an error by default).

## 8. Analysis

| Method | Params |
| --- | --- |
| `analysis.describe` | `datasetId, columns?, ddof? (1), confidence? (0.95), quantiles?` |
| `analysis.correlation` | `datasetId, columns (2-50), method: pearson\|spearman` |
| `analysis.regression` | `datasetId, model: linear\|multiple\|polynomial, y, x, degree?, intercept? (true), weights?, missing?: error\|exclude, confidence?, values?, valuesPath?` |

`describe` returns per column `n, missing, nonFiniteExcluded, ddof, mean, median, min, max,
quantiles (type 7), variance, std, standardError, meanConfidenceInterval {level, lower, upper,
method}, unit?, warnings`; fields that need more data are omitted.

`weights` is one of:

```json
{"kind": "sigma", "sigma": "absolute", "column": "cl_err"}
{"kind": "sigma", "sigma": "relative", "constant": "0.02"}
{"kind": "sigma", "sigma": "absolute", "fromUncertainty": true}
{"kind": "weight", "column": "w"}
```

`sigma` is a standard deviation of the response (weight 1/sigma^2) and must be declared `absolute`
(it sets the parameter uncertainties; normal quantiles) or `relative` (a common factor is estimated;
Student t). `weight` is always relative.

The regression result has `n, parameters, degreesOfFreedom, excludedRows, weights (with meaning),
coefficients [{term, estimate, standardError, lower, upper, statistic?, pValue?, unit?}],
covariance, confidence, residualSumOfSquares, residualStandardDeviation, rSquared?,
adjustedRSquared?, rSquaredDefinition, chiSquared?, reducedChiSquared? (sigma weights),
conditionNumber, conditionNumberRaw, solver, assumptions, warnings [{code, message}], quantities,
record, residualsDatasetId`, and `valuesDocument?, written?`. The residual dataset (predictors,
response, `fitted`, `residual`, and weights) is paged like any other; close it when done.

It is refused when parameters are not fewer than complete rows, a term is constant or linearly
dependent, weights are not positive, the problem is larger than 50 parameters or
`rows * parameters^2 > 30,000,000`, or values are missing under `missing: "error"`. A constant
response omits R squared with a warning. A failed analysis writes nothing.

**Values** (Artifact Specification, section 5). `quantities` lists `{key, value, unit?,
uncertainty?, sampleCount?}` with keys `n`, `coefficient:<term>`, `rSquared`, `adjustedRSquared`,
`residualStandardDeviation`, `residualSumOfSquares`, `degreesOfFreedom`. `values: [{quantity, name,
digits?, uncertaintyDigits?, description?}]` builds `valuesDocument`; `digits` are significant
digits, kept with trailing zeros, and without them the full double is written. `valuesPath` writes it
in canonical JSON. The host still checks reserved macro names and workspace-wide collisions, and
generates the `.tex` file.

## 9. Curve fitting and statistical tests

`analysis.fit {datasetId, model: exponential|logarithmic|power|custom, y, x, expression?,
parameters?: [{name, start?, min?, max?}], weights?, missing?, confidence?, maxEvaluations? (2000),
values?, valuesPath?}`

| Model | Formula | Starting values |
| --- | --- | --- |
| `exponential` | `a * exp(b * x)` | derived from a fit on logarithms if y has one sign, else required |
| `logarithmic` | `a + b * ln(x)` | derived |
| `power` | `a * x ** b` | as exponential; x must be positive |
| `custom` | `expression` over the columns in `x` and the named parameters | required for every parameter |

Custom models use numbers, names, `pi e`, `+ - * / **` and `sqrt exp ln log10 abs sin cos tan asin
acos atan`. Derivatives are analytic. The solver is SciPy least squares (Levenberg-Marquardt, trust
region when bounded). The result is like a regression (`coefficients` with `atBound`, `covariance`,
`correlation?`, `rSquared?` as a description only, `residualsDatasetId`, `quantities`, `record`) plus
`convergence {converged, status, message, functionEvaluations, startingValues,
startingValuesSource, relativeOffset, optimality, solver}`. Weights mean the same as for regression.

There is no partial result. `fit.not_converged` (details `convergence.lastValues`),
`fit.unidentifiable`, `fit.invalid_start`, `fit.no_start`, `fit.domain`, `fit.failed` and
`fit.unsupported_model` leave no dataset and write nothing. Only a local minimum is found. At most
20 parameters and 200,000 points.

`analysis.test {datasetId, test, confidence?, ...}`

| `test` | Input | Effect sizes (interval) |
| --- | --- | --- |
| `t_one_sample` | `column, mu?, alternative?` | Cohen d, Hedges g (noncentral t) |
| `t_two_sample` | samples, `equalVariances?` (false: Welch), `alternative?` | pooled d, g (noncentral t) |
| `t_paired` | `columns: [a, b], alternative?` | d_z, g (noncentral t) |
| `anova_oneway` | samples | eta squared (noncentral F), omega squared |
| `chi_square_goodness` | `column` (counts), `expected?` column | Cohen w |
| `chi_square_independence` | `columns` (two categorical) | Cramer V |
| `normality` | `column, method?: shapiro\|dagostino` | skewness, excess kurtosis |
| `mann_whitney` | samples, `alternative?` | rank-biserial (approximate) |
| `wilcoxon` | `columns: [a, b], alternative?` | matched rank-biserial (approximate) |
| `kruskal_wallis` | samples | epsilon squared (no interval) |

"samples" is `column` with `group`, or `columns` (one sample each). Results have `statisticName,
statistic, degreesOfFreedom?, pValue, n, effectSizes, excluded, assumptions, warnings,
interpretation`, and where defined `estimate`, `estimateMeaning`, `confidenceInterval`. Missing
values are excluded and listed. The worker never labels a result by a significance threshold; hosts
should not either. No correction for multiple comparisons and no post-hoc tests exist.

## 10. Plots

`plot.schema`, `plot.validate {config}`, and `plot.render {config, datasets: {name: datasetId},
outputs: [{format: pdf|svg|png|pgfplots|csv, path}]}`, which returns `files [{format, path, sha256,
size}]`, `series`, `fits`, `warnings`, `fonts`, `record`.

```json
{"schemaVersion": "1.0", "size": {"width": 120, "height": 90}, "dpi": 300,
 "font": {"size": 9}, "layout": {"rows": 1, "columns": 1}, "nonPositiveOnLog": "error",
 "panels": [{"x": {"label": "Angle of attack"}, "y": {"label": "$C_L$"}, "grid": true,
             "legend": "upper left",
             "series": [{"type": "fit", "data": "d", "x": "alpha_deg", "y": "cl", "model": "linear",
                         "band": "confidence", "label": "fit"}]}]}
```

* Sizes are millimetres. Series types: `line, scatter, errorbar, bar, histogram, box, heatmap,
  contour, fit, residuals, density`; the schema lists their fields. A spectrum is drawn as a `line` of
  computed data; no Fourier transform is provided.
* Axis labels get the unit of the plotted columns. Mixed units on one axis are refused
  (`plot.unit_mismatch`).
* `series[i]`: `plotted`, `dropped` (`missing`, `nonFinite`, `nonPositiveOnLog`, each with count and
  rows) and `outOfRange` (outside stated axis limits: clipped in the figure, kept in the CSV).
  Non-positive data on a log axis is `plot.non_positive_on_log` unless `nonPositiveOnLog` is
  `exclude`.
* `density {data, x, y, bins?, binsY?, scale?, colormap?}` is for more points than a scatter can
  show. The user chooses it; nothing switches to it, but `limit.plot` for a scatter or line series on
  linear axes carries `suggest: "density"` with `panel` and `series` (0-based). Every row is binned
  or reported in `dropped` and `outOfRange`; none is sampled. `bins` is 10 to 500 (default 200),
  `binsY` defaults to `bins`; `scale` is `log` (default) or `linear`; `colormap` is `viridis` or
  `cividis`. Bins span the stated axis limits, else the data; a bin holds `low <= value < high`, the
  last one also its upper edge. Empty bins are blank and a bin with one point is drawn. The colour bar
  label states the scale, n, the bin size and the rows not shown. `series[i].density` and
  `record.density` hold `bins`, `binSize`, the ranges `x` and `y`, `scale`, `maxCount` and `outside`
  (the record also `n`, `missing`, `nonFinite`). Linear axes only (`plot.density_log_axis`); one
  density, heatmap or contour per panel (`plot.density_conflict`); no PGFPlots output
  (`plot.density_pgfplots`).
* Fit bands are pointwise, over the data range only. A `prediction` band needs an unweighted fit.
* The CSV holds what was drawn: points, fitted curves with band limits, histogram bins, box
  statistics and grid cells. For a density it holds the non-empty bins (`x`, `y` the centre, `xLow`,
  `xHigh`, `yLow`, `yHigh`, `count`), not the points; the counts add up to `plotted`.
* Labels are plain text; `$...$` holds mathematics from a fixed set of commands (`plot.math`).
* `pgfplots` output is a `tikzpicture` for `\usepackage{pgfplots}` with `\pgfplotsset{compat=1.18}`
  (TikZ/PGF source; there is no separate binary PGF export). It is limited to 20,000 points. Its
  layout is close to, not identical with, the other formats. Non-Latin labels need XeLaTeX or
  LuaLaTeX with a suitable font (`plot.pgfplots_unicode`).
* **Fonts.** DejaVu Sans (shipped with Matplotlib) unless `font.family` (installed) or `font.file`
  (absolute `.ttf` path) is given. Characters it lacks, such as Hangul, are taken from NanumGothic,
  Malgun Gothic, AppleGothic or Noto if installed as TrueType; otherwise `plot.missing_glyphs`.
  PDF embeds TrueType fonts, SVG draws glyphs as paths. `fonts` records file names and hashes.
* **Determinism.** No timestamps; the same data, configuration, fonts and library versions give the
  same bytes on one machine. Identity across platforms is not claimed for figures.
* All files are rendered before any is written; a refused plot writes nothing. A write error part way
  can leave earlier files of the same request.
* Limits: 36 panels, 200,000 plotted values, 60 million PNG pixels, 250,000 grid cells.

## 11. Records and manifests

`record`: `generator {name, version}`, `protocolVersion`, `libraries`, `method`, `configuration`,
`inputs`, `units: [{column, unit}]`, `outputHash?`, and `generation: {generator, configuration}`.
`generation` can be used as a manifest's `generation`; the host adds `generationId`, `generatedAt`,
`inputs` (artifact id to content hash) and `members`. `inputContent` in its configuration holds the
source hash, or for derived data the canonical `tableHash` and lineage.

Units and other per-column facts are lists, never objects keyed by column name, because manifests
reject keys such as `token` or `password`. The host must keep that property.

## 12. Error codes

Codes are stable; messages are for people and may change.

| Group | Codes |
| --- | --- |
| Protocol | `protocol.parse`, `.invalid_request`, `.handshake_required`, `.version`, `.unknown_method`, `.duplicate_id`; `request.invalid_params`; `cancelled`; `internal` (details on stderr) |
| Limits | `limit.request_size`, `.queue`, `.file_size`, `.table`, `.cell`, `.archive`, `.datasets`, `.expression`, `.analysis`, `.memory` |
| Files | `file.path`, `.not_regular`, `.read`, `.write`, `.exists`, `.changed` |
| Import | `import.ambiguous`, `.encoding`, `.binary`, `.empty`, `.malformed`, `.bad_rows`, `.bad_values`, `.unknown_sheet`, `.unsafe_xml`, `.unsupported` |
| Data | `dataset.not_found`; `data.unknown_column`, `.not_numeric`; `metadata.invalid` |
| Pipeline | `pipeline.invalid`, `.column_exists`, `.missing_predicate`, `.type`, `.no_values`, `.zero_variance`, `.duplicate_x`, `.unknown_input`; `expression.invalid`, `.type`; `unit.unknown`, `.incompatible`, `.mismatch`, `.missing` |
| Analysis | `analysis.no_data`, `.too_few_points`, `.rank_deficient`, `.zero_variance`, `.missing_values`, `.invalid_weights`; `values.name`, `.unknown_quantity`, `.duplicate_macro`, `.non_finite` |
| Fitting and tests | `fit.not_converged`, `.unidentifiable`, `.invalid_start`, `.no_start`, `.domain`, `.failed`, `.unsupported_model`; `analysis.invalid_counts` |
| Plots | `plot.invalid`, `.unit_mismatch`, `.non_positive_on_log`, `.no_data`, `.math`, `.font`, `.missing_glyphs`, `.density_log_axis`, `.density_conflict`, `.density_pgfplots`; `limit.plot` |
| Startup | `runtime.missing_dependency` |

Warning codes (in issues, step reports and results) share the prefixes above and never fail a request.

## 13. Memory, validation and tests

Peak resident memory measured on Linux x86-64 (includes about 150 MB after start-up):

| Table | After open | Heaviest operation measured |
| --- | --- | --- |
| 200,000 x 5 (1M cells) | 290 MB | regression, 4 predictors: 530 MB |
| 1,000,000 x 1 | 340 MB | describe: 450 MB |
| 400,000 x 5 (2M cells) | 430 MB | regression, 4 predictors: 910 MB; filter, derive, sort: 520 MB |
| 2,000 x 1,000 (2M cells) | 435 MB | pipeline: 475 MB |
| 199,000 x 2 scatter, PDF, SVG, PNG, CSV | 225 MB | 340 MB |

Not measured: text-heavy tables, XLSX and JSON import, many retained datasets (up to about 1 GB more
is plausible at the 6,000,000 cell total). `limit.memory` is reported where Python can; the operating
system may also kill the process.

Validation: `test_nist.py` (univariate and linear), `test_nist_nls.py` (all 27 NIST nonlinear sets,
both starting points, at least 6 matching digits in parameters), `test_hypothesis.py` (NIST ANOVA,
SciPy), `test_golden.py` (output hashes every platform must reproduce). CI:
`.github/workflows/worker.yml`.

```
python3.13 -m venv .venv
.venv/bin/pip install --require-hashes -r worker/requirements-dev.txt
.venv/bin/python -m pytest -q worker/tests
```

Time for 1,000,000 rows x 8 numeric columns (56 MB CSV), on a 4-core Linux machine with other work on
it (load about 4). The file has 8,000,000 cells, so it opens only with `acceptCells`; the plot limit
was raised for this measurement only (as shipped a figure stops at 200,000 points). 10 columns
(10,000,000 cells, 69 MB): open 24 s and 1.2 GB, describe 9 s, regression with one predictor 6 s and
2.0 GB. The cost limit of regressions (rows x parameters squared, 30,000,000) applies to large tables
too: 1,000,000 rows allow four predictors with an intercept.

| Request | Time | Peak memory |
| --- | --- | --- |
| `dataset.open` | 15 s | 1.0 GB |
| `analysis.describe`, 8 columns | 12 s | 1.2 GB |
| `analysis.regression`, 4 predictors | 11 s | 2.2 GB |
| `plot.render`, scatter of all rows, PNG / PDF (15 MB file) | 4 s / 12 s | 1.6 GB |

The server pauses Python's cycle collector while a request runs (it doubled the time of large
requests), and a dataset's `tableHash` is computed once.

## 14. Text codes

Every sentence in a result has a stable code beside it, so that a host can translate it. The English
text stays; codes are only added (an additive change within protocol 1). Placeholders in braces are
values: fields of the object that holds the sentence, unless said otherwise. Lists are joined with
`, `.

| Where the sentence is | Code | Values |
| --- | --- | --- |
| `assumptions[]` | `assumptionCodes[]`, same order | none |
| `columns[].warnings[]` of describe | `columns[].warningCodes[]` | none |
| `quantileMethod`, `meanConfidenceInterval.method` | `quantileMethodCode`, `.methodCode` | none |
| `confidence.method` | `confidence.methodCode` | `confidence.degreesOfFreedom` |
| `weights.meaning`, `rSquaredDefinition`, `conditionNumberMethod` | the same name with `Code` | none |
| `solver` (regression), `convergence.solver` (fit) | `solverCode` | `solverMethod` (fit) |
| `convergence.message`, `convergence.startingValuesSource` | `messageCode`, `startingValuesSourceCode` | none |
| the reason in `fit.not_converged` | `details.reasonCode` | none |
| `effectSizes[].name`, `.method` | `.code`, `.methodCode` | none |
| `method` of a test, `test_variant` | `methodCode`, `testVariantCode` | none |
| `estimateMeaning` | `estimateMeaningCode` | `estimateMeaningParams` |
| `zeroHandling`, `interpretation` | the same name with `Code` | none |
| `message` of a warning or import issue | `messageCode` if present, else `code` | fields of the warning |
| `error` of `expression.row_error` | `errorCode` | `error` (only `expression_error.other`) |

`convergence.message` is SciPy's text; a status outside 0-4 has no `messageCode`.
`statisticName` (`t`, `F`, `chi-square`, `W`, `K squared`, `U`, `W+`, `H`) is a symbol and has no code. Error messages are
translated by the error's `code`. Text drawn into figures (axis labels the worker makes, such as
`count` or `residual`) is part of the figure and is not coded. The keys `flagged."error: …"` of a
pipeline step repeat the `error` of its `expression.row_error` warning.

Backquotes in the sentences are shown as apostrophes in this table.

<!-- text codes -->

| Code | English |
| --- | --- |
| `assume.mean_interval` | The confidence interval assumes independent observations and an approximately normal sampling distribution of the mean. |
| `assume.correlation_kinds` | Pearson measures linear association; Spearman measures monotonic association. |
| `assume.correlation_not_causation` | Correlation does not establish causation. |
| `assume.linear_form` | The model is linear in its parameters and its form is adequate. |
| `assume.errors_independent_exact_x` | Errors are independent with zero mean; predictors are known exactly. |
| `assume.equal_error_variance` | All responses have the same error variance. |
| `assume.error_variance_weights` | Error variances follow the stated weights. |
| `assume.normal_errors` | Intervals and p-values further assume normally distributed errors. |
| `assume.p_not_importance` | A p-value or interval says nothing about the practical or scientific importance of an effect. |
| `assume.no_extrapolation` | A polynomial must not be extrapolated beyond the data. |
| `assume.fit_form_exact_x` | The model form is adequate and predictors are known exactly. |
| `assume.fit_errors_weights` | Errors are independent with zero mean and follow the stated weights. |
| `assume.fit_linear_intervals` | Intervals use a linear approximation and can be poor for strongly nonlinear models. |
| `assume.fit_local_minimum` | Only a local minimum is found; other starting values may give another one. |
| `assume.independent_observations` | Independent observations. |
| `assume.mean_normal` | The mean is approximately normally distributed. |
| `assume.independent_pairs` | Pairs are independent of each other. |
| `assume.mean_difference_normal` | The mean difference is approximately normally distributed. |
| `assume.independent_samples` | Independent observations in independent samples. |
| `assume.sample_means_normal` | Each sample mean is approximately normally distributed. |
| `assume.equal_variances_two` | Both populations have the same variance. |
| `assume.normal_within_groups` | Approximately normal errors within each group. |
| `assume.equal_variances_groups` | Equal variances in all groups. |
| `assume.independent_categories` | Independent observations, each in one category. |
| `assume.expected_counts` | Expected counts are large enough (at least about 5) for the approximation. |
| `assume.normality_not_proven` | A large p-value does not show that the data are normal; small samples cannot reveal much, and very large ones reveal trivial departures. |
| `assume.ranks_compare_distributions` | It compares distributions; it is a test of medians only if their shapes are equal. |
| `assume.pairs` | Pairs are independent. |
| `assume.symmetric_differences` | Differences are symmetric about their median. |
| `quantile.type7` | linear interpolation of order statistics (type 7) |
| `interval.student_t_sample` | Student t, n-1 degrees of freedom, from the sample standard deviation (ddof 1) |
| `weights.relative_weight` | relative weights; the residual variance is estimated from the data |
| `weights.sigma_absolute` | weight = 1/sigma^2; sigma is the known standard deviation of each response, so it alone sets the parameter uncertainties |
| `weights.sigma_relative` | weight = 1/sigma^2; sigma is known only up to a common factor estimated from the data |
| `confidence.normal_known_sigma` | normal quantile (known sigma) |
| `confidence.student_t` | Student t with {degreesOfFreedom} degrees of freedom |
| `confidence.normal_known_sigma_linearised` | normal quantile (known sigma); linear approximation at the solution |
| `confidence.student_t_linearised` | Student t with {degreesOfFreedom} degrees of freedom; linear approximation at the solution |
| `r_squared.centred` | 1 - RSS/TSS about the (weighted) mean |
| `r_squared.uncentred` | uncentred: 1 - RSS/sum(w*y^2), because there is no intercept |
| `r_squared.nonlinear` | 1 - RSS/TSS about the (weighted) mean; descriptive only for a nonlinear model |
| `condition.scaled_columns` | 2-norm of the weighted design matrix; 'conditionNumber' after scaling each column to unit length |
| `solver.cholesky_decimal` | normal equations, Cholesky, 60-digit decimal |
| `solver.least_squares` | SciPy least_squares ({solverMethod}), analytic derivatives |
| `convergence.max_evaluations` | The maximum number of function evaluations is exceeded. |
| `convergence.gtol` | 'gtol' termination condition is satisfied. |
| `convergence.ftol` | 'ftol' termination condition is satisfied. |
| `convergence.xtol` | 'xtol' termination condition is satisfied. |
| `convergence.ftol_xtol` | Both 'ftol' and 'xtol' termination conditions are satisfied. |
| `starting.given` | given |
| `starting.log_linear` | derived from a linear fit on transformed values |
| `not_converged.not_finite` | the model is not finite at the last values |
| `not_converged.evaluation_limit` | the evaluation limit was reached |
| `not_converged.not_minimum` | the solver stopped away from a minimum |
| `effect.cohen_d` | Cohen d |
| `effect.cohen_d_paired` | Cohen d_z |
| `effect.cohen_d_pooled` | Cohen d (pooled) |
| `effect.hedges_g` | Hedges g |
| `effect.eta_squared` | eta squared |
| `effect.omega_squared` | omega squared |
| `effect.cohen_w` | Cohen w |
| `effect.cramer_v` | Cramer V |
| `effect.skewness` | skewness |
| `effect.excess_kurtosis` | excess kurtosis |
| `effect.rank_biserial` | rank-biserial correlation |
| `effect.rank_biserial_paired` | matched-pairs rank-biserial correlation |
| `effect.epsilon_squared` | epsilon squared |
| `effect_method.noncentral_t` | noncentral t interval |
| `effect_method.small_sample_correction` | d with small-sample correction |
| `effect_method.noncentral_f` | noncentral F interval |
| `effect_method.less_biased` | less biased; floored at 0 |
| `effect_method.noncentral_chi_square` | noncentral chi-square interval |
| `effect_method.fisher_z` | approximate Fisher z interval |
| `effect_method.no_interval` | no interval is provided |
| `test_method.exact` | exact |
| `test_method.exact_permutation` | exact permutation (tied ranks) |
| `test_method.normal_approximation_ties_continuity` | normal approximation with tie and continuity corrections |
| `test_method.normal_approximation_ties` | normal approximation with tie correction |
| `variant.student` | Student (equal variances) |
| `variant.welch` | Welch |
| `estimate.mean_minus_mu` | mean - mu |
| `estimate.mean_of_differences` | mean of {first} - {second} |
| `estimate.difference_of_means` | mean of {first} - mean of {second} |
| `estimate.hodges_lehmann` | Hodges-Lehmann shift, {first} - {second} |
| `estimate.median_of_differences` | median of {first} - {second} |
| `zero_handling.removed` | zero differences are removed (Wilcoxon) |
| `interpretation.p_value` | A p-value measures how compatible the data are with the null hypothesis under the stated assumptions. It does not measure the size or importance of an effect. |
| `describe.no_finite_values` | No finite values. |
| `describe.too_few_values` | At least two values are needed for spread and intervals. |
| `analysis.zero_variance_response` | The response is constant; R squared is undefined. |
| `analysis.exact_fit` | The fit is exact; estimated uncertainties are zero. |
| `analysis.ill_conditioned` | The predictors are nearly collinear; small changes in the data can change coefficients greatly. |
| `fit.ill_conditioned` | Parameters are strongly correlated; their values are poorly determined. |
| `fit.at_bound` | {parameters} ended on a bound; the covariance and intervals are not valid for it. |
| `analysis.few_degrees_of_freedom` | Only {degreesOfFreedom} residual degrees of freedom. |
| `analysis.rows_excluded` | {count} rows with missing or non-finite values were excluded. |
| `analysis.predictor_uncertainty_ignored` | Predictor uncertainties are not used; predictors are treated as exact. |
| `analysis.response_uncertainty_unused` | The response has an uncertainty that this unweighted fit does not use. |
| `test_note.shapiro_approximate` | Above 5000 values the Shapiro-Wilk p-value is approximate. |
| `test_note.dagostino_rough` | The D'Agostino-Pearson approximation is rough below 20 values. |
| `test_note.kruskal_small_groups` | Some groups have fewer than 5 values; the chi-square approximation is rough. |
| `analysis.small_expected_counts` | {count} expected counts are below 5. |
| `pipeline.kept_undefined` | {count} rows with an undefined condition were kept. |
| `expression.row_error` | {error} in {count} rows: their result is missing. |
| `pipeline.uncertainty_not_propagated` | No uncertainty is propagated to '{column}'. |
| `pipeline.still_missing` | '{column}': {count} values stay missing. |
| `pipeline.normalised` | '{column}' = (value - {shift}) / {scale}. |
| `pipeline.missing_skipped` | '{column}' ignores {count} missing or non-finite values. |
| `pipeline.rows_renumbered.groups` | Rows are now groups in order of first appearance; members are listed in 'groups'. |
| `pipeline.rows_renumbered.resample` | Rows are now the resampling points (linear interpolation). |
| `pipeline.unused_right_rows` | {count} rows of '{input}' were not used. |
| `pipeline.multiple_matches` | Some rows match several rows and are repeated. |
| `pipeline.no_extrapolation` | '{column}': {count} points outside the data are missing. |
| `pipeline.outlier_bounds` | Values outside [{low}, {high}] are flagged, not removed. |
| `pipeline.uncertainty_dropped` | '{column}' no longer has its uncertainty column '{uncertaintyColumn}'. |
| `import.encoding_guess.no_bom` | No byte order mark; {encoding} is a guess. |
| `import.encoding_guess.cp949` | Not valid UTF-8; CP949 decodes the file. |
| `import.delimiter_uncertain` | No delimiter splits the rows consistently. |
| `import.delimiter_ambiguous` | Several delimiters fit this file. |
| `import.decimal_mixed` | Both decimal points and decimal commas occur. |
| `import.decimal_or_thousands` | Commas may be thousands separators; they are read as decimal commas. |
| `import.units_row` | The second row looks like a row of units. |
| `import.header_uncertain` | All columns are text; the first row may or may not be a header. |
| `import.column_renamed` | Column {position} is named '{column}'. |
| `import.leading_zero` | '{column}' has leading zeros and is kept as text. |
| `import.mostly_numeric` | '{column}' is mostly numeric; {count} values are not numbers. |
| `import.values_set_missing` | '{column}': {count} values that are not {type} were read as missing. |
| `import.possible_missing_token` | '{column}' contains values that often mean missing. |
| `import.rows_excluded` | {count} rows with a wrong field count were excluded. |
| `import.empty_rows` | Empty sheet rows were not imported. |
| `import.blank_lines` | {count} blank lines contain no record. |
| `import.comments` | {count} leading lines start with '{prefix}'. |
| `import.quoted_comma` | Quoted values contain commas between digits. |
| `import.decimal_or_delimiter` | These may be two integer columns or one column with decimal commas. |
| `import.formula_without_value` | Some formulas have no saved result and are read as missing. |
| `import.cell_errors` | Some cells hold spreadsheet errors. |
| `import.sheet` | The workbook has several sheets. |
| `plot.error_bar_cut` | {count} error bars reach zero or below and are cut off by the log {axis} axis. |
| `plot.empty_cells` | {count} grid points have no value and stay blank. |
| `plot.no_contours` | No contour level lies within the data. |
| `plot.band_cut` | Part of the band reaches zero or below and is not drawn there. |
| `plot.out_of_range` | {count} values of series {series} in panel {panel} lie outside the axis limits and are not visible. |
| `plot.pgfplots_unicode` | The labels need XeLaTeX or LuaLaTeX with a suitable font (for Hangul, kotex). |
| `expression_error.division_by_zero` | division by zero |
| `expression_error.domain` | domain error |
| `expression_error.overflow` | overflow |
| `expression_error.underflow` | underflow |
| `expression_error.not_finite_argument` | non-finite argument |
| `expression_error.log_non_positive` | logarithm of a non-positive number |
| `expression_error.not_a_number` | result is not a number |
| `expression_error.invalid_digits` | invalid number of digits |
| `expression_error.range` | math range error |
| `expression_error.infinity_to_integer` | cannot convert float infinity to integer |
| `expression_error.other` | {error} |
