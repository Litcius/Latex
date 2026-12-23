# Data Analysis backend

`crates/analysis` (`litcius-analysis`) is the host behind Litcius Data Analysis: it runs the
[computation worker](worker-protocol.md) and works on a
[Workspace Protocol](../../WORKSPACE_PROTOCOL.md) workspace. It has no Tauri dependency, so a
desktop application and the development server can both use it.

```rust
let mut runtime = Runtime::new(worker_dir);      // folder containing litcius_worker/
runtime.bundled = Some(resources.join("python"));
let analysis = Analysis::new(runtime, events)    // events: Fn(&'static str, Value)
    .with_data_dir(app_data);                    // chosen interpreter, recent workspaces
let reply = analysis.dispatch("analysisOpen", json!({ "root": root }))?;
```

Calls block; run them off the UI thread. Arguments and results are JSON with camelCase keys.
Errors are `{ code, message, detail? }` with the codes of the [backend contract](ipc-contract.md):
`notFound`, `exists`, `conflict`, `invalidPath`, `invalidInput`, `toolMissing`, `cancelled`, `io`.
Errors from the worker carry `detail.workerCode` and the worker's own details (for example
`import.ambiguous` with `issues` and `proposedOptions`).

## Worker

* The interpreter is the bundled one if `runtime.bundled` (the applications' `resources/python`)
  has `bin/python3` or `python.exe`; it runs isolated as `python -I -B -m litcius_worker`, with the
  worker installed in it. Otherwise it is the one the user chose (`analysisSetPython`, else
  `runtime.python`), run as `python -P -B -m litcius_worker` with `PYTHONPATH` set to
  `worker_dir`. `PATH` is never searched and no shell is used. The status of a missing runtime is
  an answer, not a failure, so the application starts and can say what to do.
* Started on first use with a handshake; one process, one request at a time. Other requests wait
  (a cancel stops the wait).
* A request that is cancelled or exceeds `request_timeout` (600 s) is first cancelled; if the
  worker has not answered within `cancel_grace` (5 s) it is killed.
* A dead or killed worker fails the running request with `io` and
  `detail.reason` `workerCrashed` or `workerTimeout`, with `detail.worker.exitStatus` and the last
  8 KiB of `stderr`. The next request starts a new one. Datasets held by the old one are reloaded
  from their files when needed.

The worker is a separate process, not a sandbox.

## Operations

Every operation may carry `requestId`; `analysisCancel { requestId }` (answered `{ found }`) then
stops it from another thread. Long operations emit
`analysisProgress { requestId, stage, done, total }`. `W` below is `workspaceId`.

| Operation | Args | Result |
| --- | --- | --- |
| `analysisRuntime` | | `{ available, python, worker, libraries }` or `{ available: false, python, problem }` |
| `analysisSetPython` | `path` (or null) | As `analysisRuntime`; the file name must start with `python` |
| `analysisRecent`, `analysisRemoveRecent` | `root` for removal | `[{ root, name, openedAt }]` |
| `analysisCreate` | `root, name?` | Status; `exists` if it is already a workspace |
| `analysisOpen` | `root` | Status. Writes nothing |
| `analysisStatus` | `W` | Status |
| `analysisRecover` | `W, force?` | `{ recovered: [{ id, outcome, message? }], status }` |
| `analysisImportPreview` | `path, options?, rows?` | The worker's `import.preview` |
| `analysisImport` | `W, path, artifactId, name?, options?, metadata?, acceptProposals?, mode?, newVersion?` | `{ artifactId, path, rows, columns, issues }` |
| `analysisPage` | `W, artifactId, offset?, limit?, columns?` | The worker's `dataset.page` |
| `analysisMetadata` | `W, artifactId` | `{ artifactId, rows, columns, metadata }` |
| `analysisSetMetadata` | `W, artifactId, metadata` | Raw datasets only |
| `analysisPipelineSchema` / `Validate` | `pipeline` | The worker's `pipeline.schema` / `pipeline.validate` |
| `analysisPipelineSave` | `W, artifactId, pipeline, name?, baseHash?` | `{ artifactId, path, hash }` |
| `analysisPipelineGet` | `W, artifactId` | `{ artifactId, path, pipeline, hash }` |
| `analysisRunPipeline` | `W, datasetId, pipelineId, outputId, inputs?, overwrite?` | Publication |
| `analysisDescribe` | `W, datasetId, columns?, ddof?, confidence?, quantiles?` | Worker result; publishes nothing |
| `analysisCorrelation` | `W, datasetId, columns, method?` | Worker result; publishes nothing |
| `analysisRegression` | `W, datasetId, regression, values?, residuals?` | Worker result; publishes nothing. With `residuals`, at most 5000 rows of `{ row, x, observed, fitted, residual }` |
| `analysisPublish` | `W, datasetId, outputId, regression, values?, stem?, overwrite?` | Publication |
| `analysisFit`, `analysisTest` | `W, datasetId, fit` or `test` (fits also `values?, residuals?`) | Worker result; a test also gets `quantities`; publishes nothing |
| `analysisPublishTable`, `analysisTablePreview` | `W, datasetId, outputId, content, layout?` | A LaTeX table; the preview writes nothing |
| `analysisPlotSchema` | | `{ schema }` |
| `analysisFigurePreview` | `W, datasets, config` | `{ svg, series, fits, warnings }`, with `png` (base64, at most about 2400 px wide) in place of an `svg` over 2 MiB; writes nothing |
| `analysisPublishFigure` | `W, outputId, datasets, config, formats?, overwrite?` | PDF, configuration, plotted data (CSV) and optional `svg`, `png`, `pgfplots` |
| `analysisPublishPreview` | as `analysisPublish` | `{ files: [{ artifactId, path, text, exists }] }`; writes nothing |
| `analysisRecorded` | `W, artifactId` | `{ job }` that published it (any of the job's outputs), or `job: null` |
| `analysisRead` | `W, artifactId` | `{ artifactId, path, text }` of a numeric result, model or table |
| `analysisRegenerate` | `W, artifactId?` | `{ regenerated, failed: [{ artifactId, error }], skipped: [{ artifactId, reason }] }` |

`datasetId` and `pipelineId` are artifact ids. **Status** is
`{ workspaceId, root, name, initialized, readOnly, publicationPending, problems, artifacts }`,
each artifact `{ artifactId, type, name, path, state, reasons, regenerable }`. A **Publication** is
`{ generationId, artifacts: [{ artifactId, path }], result }`. `regression` holds `model, y, x,
degree?, intercept?, weights?, missing?, confidence?` (other keys are dropped); `values` is the
worker's list of `{ quantity, name, digits?, uncertaintyDigits?, description? }`.

## Source artifacts

Files the user authors have no `generation`. Editing them makes what was computed from them stale.

* **Raw data** (`rawDataset`). `mode: "copy"` (default) copies the file into the raw data folder;
  `"register"` records a file already inside the workspace. The original is only ever read. The
  effective import options are kept in the manifest (`import`), so the file is read the same way
  again. `newVersion: true` with an existing id adds `name.v2.ext` beside the earlier file, which
  stays, and points the artifact at it.
* **Metadata** (`datasetMetadata`, a type added by this application), id `<dataset>-metadata`, in
  the metadata folder. It is written for every import and is an input of what is computed from
  the dataset.
* **Pipelines** (`analysisConfiguration`), in the pipelines folder. With `baseHash`, a file that
  changed since it was read is not overwritten (`conflict`).

## Computed artifacts

| Operation | Artifacts published together | Default files |
| --- | --- | --- |
| `analysisRunPipeline` | `<outputId>` (`processedDataset`), `<outputId>-metadata` | `data/processed/<outputId>.csv`, `data/metadata/<outputId>.json` |
| `analysisPublish` | `<outputId>-model` (`statisticalModel`: the fit as JSON) | `analysis/models/<outputId>.json` |
| with `values` | `<outputId>-values`, `<outputId>-macros` (`numericalResult`) | `results/values/<stem>.values.json`, `.tex` |

`stem` defaults to `outputId`. An existing artifact keeps its path. Each publication is one
generation: all files and manifests or none. A manifest records generator `litcius-analysis`, the
input hashes, the library versions, the column units, and `configuration.job`: the operation, the
input artifact ids and the parameters. A failed run records a failure and leaves the previous files;
a cancelled one records nothing. A file edited by hand is not replaced (`conflict`) unless
`overwrite` is given; raw data is never replaced.

## Regeneration

`analysisRegenerate` runs recorded jobs again, in dependency order, for everything `stale`,
`failed` or `missing` (or for the one artifact given). A job names artifacts and parameters only,
never a path, a program or a script, and only jobs of the closed set above are run; nothing found
in a workspace is executed. Artifacts from other producers (hand-written manuscripts, figures and
tables) are listed as `skipped`, as are jobs whose inputs are not current or whose outputs are
frozen or edited. A job uses the current content of its pipeline.

## Limits

* Figures and tables are not generated yet.
* Describe and correlation results cannot be published.
* Importing a new version is not one atomic step with its metadata.
* One worker: paging waits while a computation runs.
* Tested on Linux; type-checked for Windows.

## Tests

```
LITCIUS_PYTHON=/path/to/venv/bin/python LITCIUS_REQUIRE_PYTHON=1 LITCIUS_REQUIRE_TEX=1 \
  cargo test -p litcius-analysis
```

Without `LITCIUS_PYTHON` the tests that need the worker say `SKIPPED` and pass.

## Application and development server

`apps/data-analysis/src-tauri` is the desktop application. Its commands are
`rpc { name, args, requestId }`, run once however often it is delivered, and `open_external { url }`.
The types of every operation and event are in `apps/data-analysis/src/platform/types.ts`. For
end-to-end tests, `litcius-devserver --analysis [--worker DIR]` serves the same operations over
`POST /rpc/{name}` and `GET /events`; the interpreter comes from `LITCIUS_PYTHON`.

## Large tables

A table over 2,000,000 cells or 1,000,000 rows is refused by the worker with `limit.table` until the
user confirms it; `detail` is forwarded to the UI. `analysisImportPreview` and `analysisImport` take
`acceptCells`. A confirmation is kept in the application's data, keyed by the content hash of the data
file, never in the workspace, so a workspace from elsewhere is asked about again: the failed operation
names the dataset in `detail.artifactId`, the UI asks, calls `analysisAcceptLarge` and repeats it. A
pipeline result no larger than a confirmed input is confirmed with it. Data files up to 256 MiB are
read.

## Published models, tables and figures

`analysisPublish` takes exactly one of `regression`, `fit` and `test` and writes
`analysis/models/<id>.json` (`<id>.test.json` for a test), and with `values` the value set and its
macro file. Table content has `kind` `rows`, `describe`, `correlation`, `regression`, `fit` or
`test` plus that computation's parameters; `layout` is `style` (`booktabs` or `plain`), `siunitx`,
`digits`, `caption` and `label`. Tables hold at most 500 rows and 20 columns. A figure
configuration may not name a font file, so that regenerating a workspace from elsewhere reads no
file the workspace chose.

Each job is recorded in its manifests and only replayed from there. An output left over from an
earlier publication with more outputs (a dropped SVG, dropped values) is not regenerated.

## Source files

An imported dataset version and its metadata are published together through the workspace journal
(`Publication::as_sources`): both appear or neither does, no generation is recorded and an existing
raw file is never changed. `analysisMetadata` returns the metadata file's `hash`;
`analysisSetMetadata` with that `baseHash` refuses to overwrite a later change.

Change impact and claim operations (`analysisImpact`, `analysisClaim*`, `analysisAudit`) are in
[impact.md](impact.md).
