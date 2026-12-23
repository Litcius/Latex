"""Request handlers. Datasets live in memory and are rebuilt by the host from configuration."""

import contextlib
import itertools
import os
import platform
from dataclasses import dataclass, field

import matplotlib
import numpy
import openpyxl
import scipy

from . import PROTOCOL, __version__, analysis, fit, hypothesis, pipeline, plot, render, values
from .errors import WorkerError
from .files import read_input, write_new
from .importer import read_table
from .table import HARD_MAX_CELLS, is_large, csv_chunks, ranges, table_hash

MAX_DATASETS = 64
MAX_TOTAL_CELLS = 6_000_000
MAX_TOTAL_CELLS_LARGE = 30_000_000
MAX_PAGE_ROWS = 1_000
MAX_PAGE_CELLS = 100_000
MAX_PAGE_CHARS = 4_000_000
MAX_LISTED_RANGES = 1_000


def libraries():
    return {"python": platform.python_version(), "numpy": numpy.__version__, "scipy": scipy.__version__,
            "openpyxl": openpyxl.__version__, "matplotlib": matplotlib.__version__}


@dataclass
class Dataset:
    table: object
    lineage: dict
    description: str = None
    extra_metadata: dict = field(default_factory=dict)
    reports: list = field(default_factory=list)
    hashed: tuple = None  # (table, its hash)


def run(session, name, params, ctx, reply=lambda result: result):
    """One request as a unit: if it fails, also in reply, none of its datasets or files remain."""
    known = set(session.datasets)
    try:
        return reply(METHODS[name](session, params, ctx))
    except BaseException:
        for dataset_id in set(session.datasets) - known:
            del session.datasets[dataset_id]
        for path in ctx.outputs:
            with contextlib.suppress(OSError):
                os.remove(path)
        raise


def _write(ctx, path, chunks):
    written = write_new(path, chunks)
    ctx.outputs.append(path)
    return written


def _param(params, key, kind, required=True):
    value = params.get(key)
    if value is None and not required:
        return None
    if not isinstance(value, kind) or (kind is int and isinstance(value, bool)):
        raise WorkerError("request.invalid_params", f"Parameter '{key}' is missing or has the wrong type.",
                          {"parameter": key})
    return value


def _credential_like(name):
    folded = name.lower().replace("_", "").replace("-", "")
    return folded in {"password", "passwd", "secret", "clientsecret", "token", "accesstoken",
                      "refreshtoken", "apikey", "privatekey", "credentials"}


class Session:
    def __init__(self):
        self.datasets = {}
        self.ids = itertools.count(1)

    def get(self, dataset_id):
        if dataset_id not in self.datasets:
            raise WorkerError("dataset.not_found", "There is no open dataset with this id.",
                              {"datasetId": dataset_id})
        return self.datasets[dataset_id]

    def add(self, dataset):
        tables = [d.table for d in (*self.datasets.values(), dataset)]
        cells = sum(t.rows * len(t.columns) for t in tables)
        # Beside a large table the user accepted, its results must still fit.
        limit = MAX_TOTAL_CELLS_LARGE if any(is_large(t.rows, len(t.columns)) for t in tables) else MAX_TOTAL_CELLS
        if len(self.datasets) >= MAX_DATASETS or cells > limit:
            raise WorkerError("limit.datasets", "Too many datasets are open; close some.")
        dataset_id = f"d{next(self.ids)}"
        self.datasets[dataset_id] = dataset
        return dataset_id

    def info(self, dataset_id):
        d = self.get(dataset_id)
        out = {"datasetId": dataset_id, "rows": d.table.rows,
               "columns": [c.meta() for c in d.table.columns], "lineage": d.lineage,
               "metadata": _metadata_document(d)}
        if d.description is not None:
            out["description"] = d.description
        return out


def _metadata_document(dataset):
    """The shape of data/metadata/*.json."""
    columns = {}
    for c in dataset.table.columns:
        meta = {k: v for k, v in c.meta().items() if k not in ("name", "type")}
        if meta:
            columns[c.name] = meta
    document = {**dataset.extra_metadata, "schemaVersion": "1.0", "columns": columns}
    if dataset.description is not None:
        document["description"] = dataset.description
    return document


def apply_metadata(dataset, metadata):
    if not isinstance(metadata, dict) or not isinstance(metadata.get("columns", {}), dict):
        raise WorkerError("metadata.invalid", "Metadata is an object with an optional 'columns' object.")
    version = metadata.get("schemaVersion", "1.0")
    if not isinstance(version, str) or version.split(".")[0] != "1":
        raise WorkerError("metadata.invalid", "Unsupported metadata schemaVersion.")
    table = dataset.table.copy()
    for name, meta in metadata.get("columns", {}).items():
        column = table.column(name)
        if not isinstance(meta, dict):
            raise WorkerError("metadata.invalid", f"Metadata of '{name}' must be an object.")
        changes = {}
        for key in ("unit", "description"):
            if key in meta:
                if not isinstance(meta[key], str) or len(meta[key]) > (200 if key == "unit" else 4000):
                    raise WorkerError("metadata.invalid", f"'{key}' of '{name}' must be short text.")
                changes[key] = meta[key]
        if "uncertainty" in meta:
            changes["uncertainty"] = _uncertainty(table, column, meta["uncertainty"])
        fields = {"name": column.name, "type": column.type, "values": column.values, "texts": column.texts,
                  "unit": column.unit, "description": column.description, "uncertainty": column.uncertainty}
        table.columns[table.columns.index(column)] = type(column)(**{**fields, **changes})
    dataset.table = table
    if "description" in metadata:
        if not isinstance(metadata["description"], str):
            raise WorkerError("metadata.invalid", "'description' must be text.")
        dataset.description = metadata["description"]
    dataset.extra_metadata.update({k: v for k, v in metadata.items()
                                   if k not in ("columns", "description", "schemaVersion") and v is not None})


def _uncertainty(table, column, spec):
    column.require_numeric()
    if isinstance(spec, dict) and set(spec) == {"constant"}:
        text = spec["constant"]
        try:
            value = float(text)
        except (TypeError, ValueError):
            value = -1.0
        if not isinstance(text, str) or not 0 <= value < float("inf"):
            raise WorkerError("metadata.invalid", "A constant uncertainty is a non-negative decimal string.")
        return {"constant": text}
    if isinstance(spec, dict) and set(spec) == {"column"} and isinstance(spec["column"], str):
        other = table.column(spec["column"])
        other.require_numeric()
        if any(isinstance(v, (int, float)) and v < 0 for v in other.values):
            raise WorkerError("metadata.invalid", "Uncertainties cannot be negative.")
        return {"column": spec["column"]}
    raise WorkerError("metadata.invalid", "Uncertainty is {\"constant\": \"0.1\"} or {\"column\": name}.")


def _units(table):
    # A list, not an object keyed by column name: manifests reject keys such as "token".
    return [{"column": c.name, "unit": c.unit} for c in table.columns if c.unit is not None]


def _record(method, configuration, inputs, units, extra=None):
    record = {"generator": {"name": "litcius_worker", "version": __version__},
              "protocolVersion": f"{PROTOCOL['major']}.{PROTOCOL['minor']}",
              "libraries": libraries(), "method": method, "configuration": configuration,
              "inputs": inputs, "units": units}
    record.update(extra or {})
    # Ready to be used as a manifest's "generation" (the host adds ids, time and input artifacts).
    record["generation"] = {
        "generator": record["generator"],
        "configuration": {"method": method, "parameters": configuration, "libraries": record["libraries"],
                          "units": units, "inputContent": inputs},
    }
    return record


def _hash(dataset, ctx):
    """table_hash of a dataset, computed once: a table is replaced, never changed."""
    if dataset.hashed is None or dataset.hashed[0] is not dataset.table:
        dataset.hashed = (dataset.table, table_hash(dataset.table, ctx))
    return dataset.hashed[1]


def _input(dataset, role, ctx):
    return {"role": role, "tableHash": _hash(dataset, ctx), "lineage": dataset.lineage}


def _summary_report(report):
    out = dict(report)
    for key in ("removed", "flagged", "filled"):
        out[key] = {}
        for reason, ids in report[key].items():
            listed = ranges(ids)
            out[key][reason] = {"count": len(ids), "ranges": listed[:MAX_LISTED_RANGES],
                                "truncated": len(listed) > MAX_LISTED_RANGES}
    out["warnings"] = report["warnings"][:100]
    if "groups" in out:
        out["groups"] = out["groups"][:MAX_LISTED_RANGES]
    return out


def import_preview(session, params, ctx):
    ctx.accept_cells = _param(params, "acceptCells", int, False) or 0
    path = _param(params, "path", str)
    data, digest = read_input(path)
    table, options, issues, extra = read_table(path, data, _param(params, "options", dict, False) or {}, ctx)
    count = min(max(_param(params, "rows", int, False) or 20, 0), 100)
    count = min(count, MAX_PAGE_CELLS // max(len(table.columns), 1))
    return {"sha256": digest, "size": len(data), "options": options, "issues": issues,
            "needsDecision": any(i["severity"] == "ambiguity" for i in issues),
            "rows": table.rows, "columns": [c.meta() for c in table.columns],
            "preview": _rows(table, table.columns, 0, count), **extra}


def dataset_open(session, params, ctx):
    ctx.accept_cells = _param(params, "acceptCells", int, False) or 0
    path = _param(params, "path", str)
    given = _param(params, "options", dict, False) or {}
    data, digest = read_input(path, _param(params, "expectedHash", str, False))
    table, options, issues, extra = read_table(path, data, given, ctx)
    # An ambiguity is settled when the caller states the option it is about.
    open_questions = [i for i in issues if i["severity"] == "ambiguity"
                      and (i.get("option") == "columnTypes" or i.get("option") not in given)]
    if open_questions and not params.get("acceptProposals"):
        raise WorkerError("import.ambiguous", "The file can be read in more than one way; state the options.",
                          {"issues": open_questions, "proposedOptions": options})
    source = {"sha256": digest, "size": len(data), "options": options}
    dataset = Dataset(table, {"source": source, "pipelines": []})
    if params.get("metadata") is not None:
        apply_metadata(dataset, params["metadata"])
    dataset_id = session.add(dataset)
    return {**session.info(dataset_id), "sha256": digest, "issues": issues, **extra,
            "record": _record("import", options, [{"role": "source", "sha256": digest}], _units(dataset.table))}


def dataset_info(session, params, ctx):
    return session.info(_param(params, "datasetId", str))


def dataset_set_metadata(session, params, ctx):
    dataset_id = _param(params, "datasetId", str)
    apply_metadata(session.get(dataset_id), _param(params, "metadata", dict))
    return session.info(dataset_id)


def _rows(table, columns, offset, limit):
    out, size = [], 0
    for i in range(offset, min(offset + limit, table.rows)):
        row = [c.texts[i] for c in columns]
        size += sum(len(t) for t in row if t is not None) + 4 * len(row)
        if out and size > MAX_PAGE_CHARS:
            break
        out.append({"row": table.row_ids[i], "cells": row})
    return out


def dataset_page(session, params, ctx):
    table = session.get(_param(params, "datasetId", str)).table
    offset = _param(params, "offset", int, False) or 0
    limit = _param(params, "limit", int, False)
    limit = 100 if limit is None else limit
    names = _param(params, "columns", list, False)
    columns = table.columns if names is None else [table.column(n) for n in names]
    if offset < 0 or not 1 <= limit <= MAX_PAGE_ROWS:
        raise WorkerError("request.invalid_params", f"offset >= 0 and limit 1..{MAX_PAGE_ROWS} are required.")
    limit = max(1, min(limit, MAX_PAGE_CELLS // max(len(columns), 1)))
    rows = _rows(table, columns, offset, limit)
    return {"offset": offset, "total": table.rows, "columns": [c.name for c in columns], "rows": rows}


def dataset_report_rows(session, params, ctx):
    dataset = session.get(_param(params, "datasetId", str))
    step, category = _param(params, "step", int), _param(params, "category", str)
    reason = _param(params, "reason", str)
    offset = _param(params, "offset", int, False) or 0
    if category not in ("removed", "flagged", "filled") or offset < 0 or not 0 <= step < len(dataset.reports) \
            or reason not in dataset.reports[step][category]:
        raise WorkerError("request.invalid_params", "There is no such report entry.")
    listed = ranges(dataset.reports[step][category][reason])
    return {"offset": offset, "total": len(listed), "ranges": listed[offset:offset + MAX_LISTED_RANGES]}


def dataset_write(session, params, ctx):
    dataset = session.get(_param(params, "datasetId", str))
    digest, size = _write(ctx, _param(params, "path", str), csv_chunks(dataset.table, ctx))
    return {"sha256": digest, "size": size, "rows": dataset.table.rows, "format": "csv"}


def dataset_close(session, params, ctx):
    session.get(_param(params, "datasetId", str))
    del session.datasets[params["datasetId"]]
    return {}


def pipeline_validate(session, params, ctx):
    pipeline.validate(_param(params, "pipeline", dict))
    return {"valid": True}


def pipeline_schema(session, params, ctx):
    return {"schema": pipeline.schema()}


def pipeline_run(session, params, ctx):
    dataset_id = _param(params, "datasetId", str)
    source = session.get(dataset_id)
    config = _param(params, "pipeline", dict)
    named = _param(params, "inputs", dict, False) or {}
    others = {name: session.get(value) for name, value in named.items()}
    if any(is_large(d.table.rows, len(d.table.columns)) for d in (source, *others.values())):
        ctx.accept_cells = HARD_MAX_CELLS
    table, reports, sensitive = pipeline.run(source.table, config, ctx, {n: d.table for n, d in others.items()})
    lineage = {"source": source.lineage["source"], "pipelines": source.lineage["pipelines"] + [config]}
    if others:
        lineage["inputs"] = {n: d.lineage for n, d in others.items()}
    result = Dataset(table, lineage, source.description, dict(source.extra_metadata), reports)
    output_hash = _hash(result, ctx)
    written = None
    if params.get("outputPath") is not None:
        digest, size = _write(ctx, _param(params, "outputPath", str), csv_chunks(table, ctx))
        written = {"sha256": digest, "size": size}
    inputs = [_input(source, "data", ctx)] + [_input(d, name, ctx) for name, d in others.items()]
    new_id = session.add(result)
    out = {**session.info(new_id), "outputHash": output_hash, "platformSensitive": sensitive,
           "steps": [_summary_report(r) for r in reports],
           "record": _record("pipeline", config, inputs, _units(table), {"outputHash": output_hash})}
    if written:
        out["written"] = written
    return out


def analysis_describe(session, params, ctx):
    dataset = session.get(_param(params, "datasetId", str))
    configuration = {k: v for k, v in params.items() if k != "datasetId" and v is not None}
    result = analysis.describe(dataset.table, params, ctx)
    result["record"] = _record("descriptive", configuration, [_input(dataset, "data", ctx)], _units(dataset.table))
    return result


def analysis_correlation(session, params, ctx):
    dataset = session.get(_param(params, "datasetId", str))
    configuration = {k: v for k, v in params.items() if k != "datasetId" and v is not None}
    result = analysis.correlation(dataset.table, params, ctx)
    result["record"] = _record("correlation", configuration, [_input(dataset, "data", ctx)], _units(dataset.table))
    return result


def analysis_regression(session, params, ctx):
    dataset = session.get(_param(params, "datasetId", str))
    configuration = {k: v for k, v in params.items()
                     if k not in ("datasetId", "values", "valuesPath") and v is not None}
    result, residuals = analysis.regression(dataset.table, params, ctx)
    return _finish_model(session, dataset, params, result, residuals, "regression", configuration, ctx)


def analysis_fit(session, params, ctx):
    dataset = session.get(_param(params, "datasetId", str))
    configuration = {k: v for k, v in params.items()
                     if k not in ("datasetId", "values", "valuesPath") and v is not None}
    result, residuals, _ = fit.fit(dataset.table, params, ctx)
    return _finish_model(session, dataset, params, result, residuals, "fit", configuration, ctx)


def analysis_test(session, params, ctx):
    dataset = session.get(_param(params, "datasetId", str))
    configuration = {k: v for k, v in params.items() if k != "datasetId" and v is not None}
    result = hypothesis.run(dataset.table, params, ctx)
    result["record"] = _record("test", configuration, [_input(dataset, "data", ctx)], _units(dataset.table))
    return result


def plot_schema(session, params, ctx):
    return {"schema": plot.schema()}


def plot_validate(session, params, ctx):
    plot.validate(_param(params, "config", dict))
    return {"valid": True}


FORMATS = ("pdf", "svg", "png", "pgfplots", "csv")


def plot_render(session, params, ctx):
    config = _param(params, "config", dict)
    plot.validate(config)
    named = _param(params, "datasets", dict)
    datasets = {name: session.get(value) for name, value in named.items()}
    outputs = _param(params, "outputs", list)
    if not outputs or not all(isinstance(o, dict) and o.get("format") in FORMATS and isinstance(o.get("path"), str)
                              for o in outputs):
        raise WorkerError("request.invalid_params", f"'outputs' is a list of {{format: {'|'.join(FORMATS)}, path}}.")
    if len({o["path"] for o in outputs}) != len(outputs):
        raise WorkerError("request.invalid_params", "Each output needs its own path.")
    for output in outputs:
        if os.path.lexists(output["path"]):
            raise WorkerError("file.exists", "An output file already exists; the worker never overwrites.")
    scene = plot.Scene(config, {n: d.table for n, d in datasets.items()}, ctx).build()
    wanted = {o["format"] for o in outputs}
    files, fonts = render.matplotlib_files(scene, [f for f in ("pdf", "svg", "png") if f in wanted], ctx)
    warnings = list(scene.warnings)
    if "pgfplots" in wanted:
        files["pgfplots"], notes = render.pgfplots(scene, ctx)
        warnings += notes
    if "csv" in wanted:
        files["csv"] = b"".join(scene.csv())
    ctx.check()
    written = []
    for output in outputs:
        digest, size = _write(ctx, output["path"], [files[output["format"]]])
        written.append({"format": output["format"], "path": output["path"], "sha256": digest, "size": size})
    inputs = [_input(d, name, ctx) for name, d in datasets.items()]
    units = [{"dataset": n, **u} for n, d in datasets.items() for u in _units(d.table)]
    record = _record("plot", config, inputs, units, {"fonts": fonts})
    if scene.density:
        # The bins as used, defaults included.
        record["density"] = record["generation"]["configuration"]["density"] = scene.density
    return {"files": written, "series": scene.report, "fits": scene.fits, "warnings": warnings, "fonts": fonts,
            "record": record}


def _finish_model(session, dataset, params, result, residuals, method, configuration, ctx):
    result["quantities"] = analysis.quantities(result)
    result["record"] = _record(method, configuration, [_input(dataset, "data", ctx)], _units(dataset.table))
    if params.get("values") is not None:
        result["valuesDocument"] = values.build(result["quantities"], params["values"])
    if params.get("valuesPath") is not None:
        if "valuesDocument" not in result:
            raise WorkerError("request.invalid_params", "'valuesPath' needs 'values'.")
        digest, size = _write(ctx, _param(params, "valuesPath", str),
                              [values.canonical_json(result["valuesDocument"])])
        result["written"] = {"sha256": digest, "size": size}
    residual_set = Dataset(residuals, {**dataset.lineage, method: configuration})
    result["residualsDatasetId"] = session.add(residual_set)
    return result


METHODS = {
    "import.preview": import_preview, "dataset.open": dataset_open, "dataset.info": dataset_info,
    "dataset.setMetadata": dataset_set_metadata, "dataset.page": dataset_page,
    "dataset.reportRows": dataset_report_rows, "dataset.write": dataset_write, "dataset.close": dataset_close,
    "pipeline.schema": pipeline_schema, "pipeline.validate": pipeline_validate, "pipeline.run": pipeline_run,
    "analysis.describe": analysis_describe, "analysis.correlation": analysis_correlation,
    "analysis.regression": analysis_regression, "analysis.fit": analysis_fit, "analysis.test": analysis_test,
    "plot.schema": plot_schema, "plot.validate": plot_validate, "plot.render": plot_render,
}
