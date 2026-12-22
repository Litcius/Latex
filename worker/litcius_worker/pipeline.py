"""Non-destructive processing steps described by a serialisable configuration."""

import json
import math
from decimal import Decimal

from . import units
from .errors import WorkerError
from .expr import Expression
from .table import DEC, Column, Table, check_size, format_value, ranges

SCHEMA_VERSION = "1.0"
MAX_STEPS = 100

_text = {"type": "string", "minLength": 1, "maxLength": 200}
_texts = {"type": "array", "items": _text, "minItems": 1, "maxItems": 2000}
_number = {"type": "number"}
_bool = {"type": "boolean"}


def _enum(*values):
    return {"enum": list(values)}


def _items(required, **properties):
    return {"type": "array", "minItems": 1, "maxItems": 2000, "items": {
        "type": "object", "required": required, "additionalProperties": False, "properties": properties}}


AGGREGATES = ("count", "sum", "mean", "median", "min", "max", "std", "var")

# op -> (required parameters, parameter schemas)
STEPS = {
    "filter": (["where"], {"where": _text | {"maxLength": 2000}, "onMissing": _enum("error", "keep", "remove")}),
    "sort": (["by"], {"by": _items(["column"], column=_text, descending=_bool),
                      "missing": _enum("first", "last")}),
    "select": (["columns"], {"columns": _texts}),
    "rename": (["columns"], {"columns": _items(["from", "to"], **{"from": _text, "to": _text})}),
    "derive": (["name", "expression"], {"name": _text, "expression": _text | {"maxLength": 2000},
                                        "unit": _text, "description": _text, "replace": _bool}),
    "missing": (["strategy"], {"strategy": _enum("drop_rows", "fill_value", "fill_mean", "fill_median",
                                                 "forward_fill", "interpolate"),
                               "columns": _texts, "value": {"type": ["number", "string", "boolean"]},
                               "x": _text}),
    "duplicates": (["action"], {"action": _enum("flag", "remove"), "columns": _texts,
                                "keep": _enum("first", "last"), "flagColumn": _text}),
    "convert_unit": (["column", "to"], {"column": _text, "to": _text, "from": _text, "as": _text}),
    "normalize": (["column", "method"], {"column": _text, "method": _enum("minmax", "zscore", "max_abs"),
                                         "ddof": _enum(0, 1), "as": _text}),
    "aggregate": (["by", "aggregations"], {
        "by": _texts, "aggregations": _items(["column", "function", "as"], column=_text,
                                             function=_enum(*AGGREGATES), **{"as": _text})}),
    "merge": (["input", "on"], {"input": _text, "on": _items(["left", "right"], left=_text, right=_text),
                                "how": _enum("inner", "left")}),
    "resample": (["x", "columns"], {
        "x": _text, "columns": _texts, "at": {"type": "array", "items": _number, "minItems": 1,
                                              "maxItems": 100000},
        "grid": {"type": "object", "required": ["start", "stop", "count"], "additionalProperties": False,
                 "properties": {"start": _number, "stop": _number,
                                "count": {"type": "integer", "minimum": 2, "maximum": 1000000}}}}),
    "outliers": (["column", "method"], {"column": _text, "method": _enum("iqr", "zscore", "mad"),
                                        "threshold": {"type": "number", "exclusiveMinimum": 0},
                                        "flagColumn": _text}),
}


def schema():
    common = {"op": None, "id": _text, "enabled": _bool}
    variants = []
    for op, (required, properties) in STEPS.items():
        variants.append({"type": "object", "required": ["op", *required], "additionalProperties": False,
                         "properties": {**common, "op": {"const": op}, **properties}})
    return {"$schema": "https://json-schema.org/draft/2020-12/schema",
            "$id": "urn:litcius:worker:v1:pipeline", "title": "Processing pipeline", "type": "object",
            "required": ["schemaVersion", "steps"], "additionalProperties": False,
            "properties": {"schemaVersion": {"const": SCHEMA_VERSION},
                           "steps": {"type": "array", "maxItems": MAX_STEPS, "items": {"oneOf": variants}}}}


def check_rule(value, rule, where, code="pipeline.invalid"):
    """The subset of JSON Schema used by the pipeline and plot configurations."""
    def bad(message):
        raise WorkerError(code, f"{where}: {message}")

    if "enum" in rule:
        if isinstance(value, bool) or value not in rule["enum"]:
            bad(f"must be one of {rule['enum']}")
        return
    kinds = {"string": str, "boolean": bool, "number": (int, float), "integer": int,
             "array": list, "object": dict}
    allowed = rule["type"] if isinstance(rule["type"], list) else [rule["type"]]
    if not any(isinstance(value, kinds[k]) and (k == "boolean" or not isinstance(value, bool)) for k in allowed):
        bad(f"must be of type {'/'.join(allowed)}")
    if isinstance(value, str) and not rule.get("minLength", 0) <= len(value) <= rule.get("maxLength", 32768):
        bad("has an invalid length")
    if isinstance(value, float) and not math.isfinite(value):
        bad("must be finite")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if value < rule.get("minimum", value) or value > rule.get("maximum", value):
            bad("is out of range")
        if "exclusiveMinimum" in rule and value <= rule["exclusiveMinimum"]:
            bad("is out of range")
    if isinstance(value, list):
        if not rule.get("minItems", 0) <= len(value) <= rule.get("maxItems", len(value)):
            bad("has an invalid number of items")
        for k, item in enumerate(value):
            check_rule(item, rule["items"], f"{where}[{k}]", code)
    if isinstance(value, dict):
        for key in rule.get("required", []):
            if key not in value:
                bad(f"'{key}' is required")
        for key, item in value.items():
            if key not in rule["properties"]:
                bad(f"unknown parameter '{key}'")
            check_rule(item, rule["properties"][key], f"{where}.{key}", code)


def validate(config):
    if not isinstance(config, dict) or config.get("schemaVersion") != SCHEMA_VERSION:
        raise WorkerError("pipeline.invalid", f"A pipeline needs schemaVersion \"{SCHEMA_VERSION}\".")
    steps = config.get("steps")
    if not isinstance(steps, list) or len(steps) > MAX_STEPS or set(config) != {"schemaVersion", "steps"}:
        raise WorkerError("pipeline.invalid", "A pipeline has 'schemaVersion' and a list 'steps' only.")
    for index, step in enumerate(steps):
        if not isinstance(step, dict) or step.get("op") not in STEPS:
            raise WorkerError("pipeline.invalid", f"steps[{index}]: unknown operation.", {"step": index})
        required, properties = STEPS[step["op"]]
        rule = {"type": "object", "required": required,
                "properties": {"op": _text, "id": _text, "enabled": _bool, **properties}}
        check_rule(step, rule, f"steps[{index}]")
        if step["op"] in ("derive", "filter"):
            Expression(step["expression" if step["op"] == "derive" else "where"])
        if step["op"] == "resample" and ("at" in step) == ("grid" in step):
            raise WorkerError("pipeline.invalid", f"steps[{index}]: give exactly one of 'at' and 'grid'.")


class Report:
    def __init__(self):
        self.removed, self.flagged, self.filled, self.warnings = {}, {}, {}, []
        self.platform_sensitive = False

    def warn(self, code, message, rows=None, count=None):
        entry = {"code": code, "message": message}
        if count is not None:
            entry["count"] = count
        if rows is not None:
            entry["rows"] = rows
        self.warnings.append(entry)


def _new_column(table, name):
    if name in table.names():
        raise WorkerError("pipeline.column_exists", f"A column named '{name}' already exists.", {"column": name})


def _replace(table, column, name=None):
    """Put column where `name` is, or append it under a new name."""
    for k, existing in enumerate(table.columns):
        if existing.name == name:
            table.columns[k] = column
            return
    _new_column(table, column.name)
    table.columns.append(column)


def _group_key(column, i):
    value = column.values[i]
    if value is None:
        return None
    return column.decimal(i) if column.type in ("number", "integer") and math.isfinite(value) else value


def _sorted_indices(table, column, descending, order):
    present = [i for i in order if column.values[i] is not None]
    absent = [i for i in order if column.values[i] is None]
    key = column.values.__getitem__
    return sorted(present, key=key, reverse=descending), absent


def _decimals(column, indices=None):
    out = []
    for i in range(len(column.values)) if indices is None else indices:
        d = column.decimal(i)
        if d is not None:
            out.append(d)
    return out


def mean(values):
    total = Decimal(0)
    for v in values:
        total = DEC.add(total, v)
    return DEC.divide(total, len(values))


def variance(values, ddof):
    center = mean(values)
    total = Decimal(0)
    for v in values:
        d = DEC.subtract(v, center)
        total = DEC.add(total, DEC.multiply(d, d))
    return DEC.divide(total, len(values) - ddof)


def quantile(ordered, q):
    """Linear interpolation between order statistics (Hyndman-Fan type 7)."""
    position = DEC.multiply(Decimal(len(ordered) - 1), Decimal(str(q)))
    low = int(position)
    fraction = DEC.subtract(position, Decimal(low))
    if fraction == 0:
        return ordered[low]
    return DEC.add(ordered[low], DEC.multiply(fraction, DEC.subtract(ordered[low + 1], ordered[low])))


def _to_float(value):
    return None if value is None else float(value)


def step_filter(table, step, report, ctx, inputs):
    expression = Expression(step["where"])
    values, errors = expression.evaluate(table, ctx)
    report.platform_sensitive = expression.platform_sensitive
    _row_errors(table, errors, report)
    if any(v is not None and not isinstance(v, bool) for v in values):
        raise WorkerError("expression.type", "A filter expression must give true or false.")
    unknown = [i for i, v in enumerate(values) if v is None]
    policy = step.get("onMissing", "error")
    if unknown and policy == "error":
        raise WorkerError("pipeline.missing_predicate",
                          "The condition is undefined for some rows; set onMissing to 'keep' or 'remove'.",
                          {"count": len(unknown), "rows": ranges(table.row_ids[i] for i in unknown)[:100]})
    keep = [i for i, v in enumerate(values) if v or (v is None and policy == "keep")]
    false = [table.row_ids[i] for i, v in enumerate(values) if v is False]
    if false:
        report.removed["condition_false"] = false
    if unknown and policy == "remove":
        report.removed["condition_missing"] = [table.row_ids[i] for i in unknown]
    elif unknown:
        report.warn("pipeline.kept_undefined", f"{len(unknown)} rows with an undefined condition were kept.")
    return table.take(keep)


def _row_errors(table, errors, report):
    for message, indices in sorted(errors.items()):
        report.warn("expression.row_error", f"{message} in {len(indices)} rows: their result is missing.",
                    ranges(table.row_ids[i] for i in indices)[:1000], len(indices))
        report.flagged[f"error: {message}"] = [table.row_ids[i] for i in indices]


def step_sort(table, step, report, ctx, inputs):
    order = list(range(table.rows))
    # Stable sorts from the last key to the first.
    for key in reversed(step["by"]):
        ctx.check()
        column = table.column(key["column"])
        present, absent = _sorted_indices(table, column, key.get("descending", False), order)
        order = absent + present if step.get("missing") == "first" else present + absent
    return table.take(order)


def step_select(table, step, report, ctx, inputs):
    names = step["columns"]
    if len(set(names)) != len(names):
        raise WorkerError("pipeline.invalid", "'select' names a column twice.")
    return Table([table.column(n) for n in names], table.row_ids)


def step_rename(table, step, report, ctx, inputs):
    mapping = {}
    for pair in step["columns"]:
        table.column(pair["from"])
        mapping[pair["from"]] = pair["to"]
    names = [mapping.get(c.name, c.name) for c in table.columns]
    if len(set(names)) != len(names):
        raise WorkerError("pipeline.column_exists", "Renaming would give two columns the same name.")
    columns = []
    for column, name in zip(table.columns, names):
        uncertainty = column.uncertainty
        if uncertainty and uncertainty.get("column") in mapping:
            uncertainty = {"column": mapping[uncertainty["column"]]}
        columns.append(Column(name, column.type, column.values, column.texts, column.unit,
                              column.description, uncertainty))
    return Table(columns, table.row_ids)


def step_derive(table, step, report, ctx, inputs):
    name = step["name"]
    if name in table.names() and not step.get("replace"):
        _new_column(table, name)
    expression = Expression(step["expression"])
    values, errors = expression.evaluate(table, ctx)
    report.platform_sensitive = expression.platform_sensitive
    _row_errors(table, errors, report)
    kinds = {type(v) for v in values if v is not None}
    if kinds <= {bool} and kinds:
        kind = "boolean"
    elif kinds <= {float, int}:
        kind = "number"
    elif kinds <= {str}:
        kind = "text"
    else:
        raise WorkerError("expression.type", "The expression gives values of different types.")
    if kind == "number":
        values = [None if v is None else float(v) for v in values]
    if any(table.column(n).uncertainty for n in expression.columns):
        report.warn("pipeline.uncertainty_not_propagated", f"No uncertainty is propagated to '{name}'.")
    out = table.copy()
    _replace(out, Column.computed(name, kind, values, unit=step.get("unit"),
                                  description=step.get("description")), name if step.get("replace") else None)
    return out


def step_missing(table, step, report, ctx, inputs):
    strategy = step["strategy"]
    names = step.get("columns") or table.names()
    columns = [table.column(n) for n in names]
    if strategy == "drop_rows":
        drop = [i for i in range(table.rows) if any(c.values[i] is None for c in columns)]
        if drop:
            report.removed["missing_value"] = [table.row_ids[i] for i in drop]
        dropped = set(drop)
        return table.take([i for i in range(table.rows) if i not in dropped])
    if strategy == "fill_value" and "value" not in step:
        raise WorkerError("pipeline.invalid", "'fill_value' needs 'value'.")
    if strategy == "interpolate" and "x" not in step:
        raise WorkerError("pipeline.invalid", "'interpolate' needs 'x'.")
    out = table.copy()
    for column in columns:
        ctx.check()
        absent = [i for i, v in enumerate(column.values) if v is None]
        if not absent:
            continue
        kind, values, texts = column.type, list(column.values), list(column.texts)
        fills = {}
        if strategy == "fill_value":
            value = step["value"]
            expected = {"text": str, "boolean": bool, "integer": int, "number": (int, float)}[kind]
            if not isinstance(value, expected) or (kind != "boolean" and isinstance(value, bool)):
                raise WorkerError("pipeline.type", f"The fill value does not fit the {kind} column '{column.name}'.")
            value = float(value) if kind == "number" else value
            fills = dict.fromkeys(absent, value)
        elif strategy in ("fill_mean", "fill_median"):
            column.require_numeric()
            present = _decimals(column)
            if not present:
                raise WorkerError("pipeline.no_values", f"'{column.name}' has no values to average.")
            value = mean(present) if strategy == "fill_mean" else quantile(sorted(present), "0.5")
            fills, kind = dict.fromkeys(absent, float(value)), "number"
        elif strategy == "forward_fill":
            last = None
            for i, v in enumerate(values):
                if v is not None:
                    last = v
                elif last is not None:
                    fills[i] = last
        else:
            column.require_numeric()
            x = table.column(step["x"])
            x.require_numeric()
            if x.name == column.name:
                continue
            points = _points(x, column)
            for i in absent:
                at = x.decimal(i)
                if at is not None:
                    y = _interpolate(points, at)
                    if y is not None:
                        fills[i] = float(y)
            kind = "number" if fills else kind
        for i, value in fills.items():
            values[i] = float(value) if kind == "number" else value
            texts[i] = format_value(values[i])
        if kind == "number" and column.type == "integer":
            values = [None if v is None else float(v) for v in values]
        if fills:
            report.filled[column.name] = [table.row_ids[i] for i in sorted(fills)]
        if len(fills) < len(absent):
            report.warn("pipeline.still_missing", f"'{column.name}': {len(absent) - len(fills)} values stay missing.",
                        ranges(table.row_ids[i] for i in absent if i not in fills)[:1000])
        _replace(out, Column(column.name, kind, values, texts, column.unit, column.description,
                             column.uncertainty), column.name)
    return out


def _points(x, y):
    points = []
    for i in range(len(x.values)):
        a, b = x.decimal(i), y.decimal(i)
        if a is not None and b is not None:
            points.append((a, b))
    points.sort(key=lambda p: p[0])
    if any(points[k][0] == points[k - 1][0] for k in range(1, len(points))):
        raise WorkerError("pipeline.duplicate_x", f"'{x.name}' has repeated values; aggregate them first.")
    return points


def _interpolate(points, at):
    """Linear, never extrapolating."""
    if not points or at < points[0][0] or at > points[-1][0]:
        return None
    low, high = 0, len(points) - 1
    while high - low > 1:
        mid = (low + high) // 2
        if points[mid][0] <= at:
            low = mid
        else:
            high = mid
    (x0, y0), (x1, y1) = points[low], points[high]
    if at == x0:
        return y0
    if at == x1:
        return y1
    slope = DEC.divide(DEC.subtract(y1, y0), DEC.subtract(x1, x0))
    return DEC.add(y0, DEC.multiply(slope, DEC.subtract(at, x0)))


def step_duplicates(table, step, report, ctx, inputs):
    columns = [table.column(n) for n in step.get("columns") or table.names()]
    keys = [tuple(_group_key(c, i) for c in columns) for i in range(table.rows)]
    order = range(table.rows)
    if step.get("keep") == "last":
        order = reversed(order)
    seen, duplicate = set(), [False] * table.rows
    for i in order:
        ctx.tick("duplicates", i, table.rows)
        duplicate[i] = keys[i] in seen
        seen.add(keys[i])
    ids = [table.row_ids[i] for i, d in enumerate(duplicate) if d]
    if step["action"] == "remove":
        if ids:
            report.removed["duplicate"] = ids
        return table.take([i for i, d in enumerate(duplicate) if not d])
    out = table.copy()
    name = step.get("flagColumn", "duplicate")
    _replace(out, Column.computed(name, "boolean", duplicate))
    if ids:
        report.flagged["duplicate"] = ids
    return out


def step_convert(table, step, report, ctx, inputs):
    column = table.column(step["column"])
    column.require_numeric()
    source = step.get("from", column.unit)
    if source is None:
        raise WorkerError("unit.missing", f"'{column.name}' has no unit; give 'from'.")
    if column.unit is not None and source != column.unit:
        raise WorkerError("unit.mismatch", f"'{column.name}' is in '{column.unit}', not '{source}'.")
    scale, shift = units.conversion(source, step["to"])

    def convert(value, offset):
        return None if value is None else float(DEC.add(DEC.multiply(value, scale), offset))

    values = []
    for i in range(table.rows):
        ctx.tick("convert", i, table.rows)
        raw = column.values[i]
        d = column.decimal(i)
        values.append(convert(d, shift) if d is not None else (None if raw is None else raw))
    name = step.get("as", column.name)
    out = table.copy()
    uncertainty = column.uncertainty
    if uncertainty and "constant" in uncertainty:
        uncertainty = {"constant": repr(convert(Decimal(uncertainty["constant"]), Decimal(0)))}
    elif uncertainty:
        other = table.column(uncertainty["column"])
        other.require_numeric()
        new_name = f"{other.name}_{step['to']}"
        scaled = [convert(other.decimal(i), Decimal(0)) for i in range(table.rows)]
        _replace(out, Column.computed(new_name, "number", scaled, unit=step["to"]))
        uncertainty = {"column": new_name}
    converted = Column.computed(name, "number", values, unit=step["to"], description=column.description,
                                uncertainty=uncertainty)
    _replace(out, converted, column.name if name == column.name else None)
    return out


def step_normalize(table, step, report, ctx, inputs):
    column = table.column(step["column"])
    column.require_numeric()
    present = _decimals(column)
    if not present:
        raise WorkerError("pipeline.no_values", f"'{column.name}' has no values.")
    method = step["method"]
    if method == "minmax":
        shift, scale = min(present), DEC.subtract(max(present), min(present))
    elif method == "max_abs":
        shift, scale = Decimal(0), max(abs(v) for v in present)
    else:
        ddof = step.get("ddof", 1)
        if len(present) <= ddof:
            raise WorkerError("pipeline.no_values", "Too few values for a z-score.")
        shift, scale = mean(present), DEC.sqrt(variance(present, ddof))
    if scale == 0:
        raise WorkerError("pipeline.zero_variance", f"'{column.name}' cannot be normalised: zero spread.")
    values = []
    for i in range(table.rows):
        ctx.tick("normalise", i, table.rows)
        d = column.decimal(i)
        values.append(None if d is None else float(DEC.divide(DEC.subtract(d, shift), scale)))
    out = table.copy()
    name = step.get("as", column.name)
    _replace(out, Column.computed(name, "number", values, unit="1", description=column.description),
             column.name if name == column.name else None)
    report.warn("pipeline.normalised",
                f"'{name}' = (value - {float(shift)!r}) / {float(scale)!r}.")
    return out


def step_aggregate(table, step, report, ctx, inputs):
    keys = [table.column(n) for n in step["by"]]
    groups = {}
    for i in range(table.rows):
        ctx.tick("group", i, table.rows)
        groups.setdefault(tuple(_group_key(c, i) for c in keys), []).append(i)
    members = list(groups.values())
    columns = [c.take([g[0] for g in members]) for c in keys]
    for spec in step["aggregations"]:
        column = table.column(spec["column"])
        function = spec["function"]
        if function != "count":
            column.require_numeric()
        values, skipped = [], 0
        for g, indices in enumerate(members):
            ctx.tick("aggregate", g, len(members), 64)
            if function == "count":
                values.append(sum(column.values[i] is not None for i in indices))
                continue
            present = _decimals(column, indices)
            skipped += len(indices) - len(present)
            if not present or (function in ("std", "var") and len(present) < 2):
                values.append(None)
            elif function == "sum":
                total = Decimal(0)
                for v in present:
                    total = DEC.add(total, v)
                values.append(float(total))
            elif function == "mean":
                values.append(float(mean(present)))
            elif function == "median":
                values.append(float(quantile(sorted(present), "0.5")))
            elif function in ("min", "max"):
                values.append(float((min if function == "min" else max)(present)))
            else:
                spread = variance(present, 1)
                values.append(float(DEC.sqrt(spread) if function == "std" else spread))
        if skipped:
            report.warn("pipeline.missing_skipped",
                        f"'{spec['as']}' ignores {skipped} missing or non-finite values.")
        unit = None
        if function in ("sum", "mean", "median", "min", "max", "std"):
            unit = column.unit
        columns.append(Column.computed(spec["as"], "integer" if function == "count" else "number",
                                       values, unit=unit))
    names = [c.name for c in columns]
    if len(set(names)) != len(names):
        raise WorkerError("pipeline.column_exists", "Aggregation gives two columns the same name.")
    for column in columns:
        column.uncertainty = None
    report.warn("pipeline.rows_renumbered",
                "Rows are now groups in order of first appearance; members are listed in 'groups'.")
    report.groups = [ranges(table.row_ids[i] for i in g) for g in members]
    return Table(columns, list(range(1, len(members) + 1)))


def step_merge(table, step, report, ctx, inputs):
    if step["input"] not in inputs:
        raise WorkerError("pipeline.unknown_input", f"No input named '{step['input']}' was supplied.")
    other = inputs[step["input"]]
    left = [table.column(p["left"]) for p in step["on"]]
    right = [other.column(p["right"]) for p in step["on"]]
    for a, b in zip(left, right):
        numeric = {"number", "integer"}
        if a.type != b.type and not {a.type, b.type} <= numeric:
            raise WorkerError("pipeline.type", f"Key columns '{a.name}' and '{b.name}' have different types.")
    index = {}
    for j in range(other.rows):
        key = tuple(_group_key(c, j) for c in right)
        if None not in key:
            index.setdefault(key, []).append(j)
    pairs, unmatched, used = [], [], set()
    multiplied = False
    for i in range(table.rows):
        ctx.tick("merge", i, table.rows)
        key = tuple(_group_key(c, i) for c in left)
        matches = index.get(key, [])
        multiplied = multiplied or len(matches) > 1
        for j in matches:
            pairs.append((i, j))
            used.add(j)
        if not matches:
            unmatched.append(table.row_ids[i])
            if step.get("how") == "left":
                pairs.append((i, None))
        check_size(len(pairs), len(table.columns) + len(other.columns))
    if unmatched:
        if step.get("how") == "left":
            report.flagged["unmatched"] = unmatched
        else:
            report.removed["no_match"] = unmatched
    if len(used) < other.rows:
        report.warn("pipeline.unused_right_rows", f"{other.rows - len(used)} rows of '{step['input']}' were not used.",
                    ranges(other.row_ids[j] for j in range(other.rows) if j not in used)[:1000])
    if multiplied:
        report.warn("pipeline.multiple_matches", "Some rows match several rows and are repeated.")
    out = table.take([i for i, _ in pairs])
    keys = {p["right"] for p in step["on"]}
    renamed = {}
    for column in other.columns:
        if column.name not in keys:
            renamed[column.name] = f"{column.name}_{step['input']}" if column.name in out.names() else column.name
    for column in other.columns:
        if column.name not in renamed:
            continue
        uncertainty = column.uncertainty
        if uncertainty and "column" in uncertainty:
            target = uncertainty["column"]
            uncertainty = {"column": renamed[target]} if target in renamed else None
        out_column = Column(renamed[column.name], column.type,
                            [None if j is None else column.values[j] for _, j in pairs],
                            [None if j is None else column.texts[j] for _, j in pairs],
                            column.unit, column.description, uncertainty)
        _replace(out, out_column)
    return out


def step_resample(table, step, report, ctx, inputs):
    x = table.column(step["x"])
    x.require_numeric()
    if "at" in step:
        at = [Decimal(repr(v)) for v in step["at"]]
    else:
        grid = step["grid"]
        start, stop, count = Decimal(repr(grid["start"])), Decimal(repr(grid["stop"])), grid["count"]
        span = DEC.subtract(stop, start)
        at = [DEC.add(start, DEC.divide(DEC.multiply(span, k), count - 1)) for k in range(count)]
    check_size(len(at), len(step["columns"]) + 1)
    columns = [Column.computed(x.name, "number", [float(v) for v in at], unit=x.unit,
                               description=x.description)]
    for name in step["columns"]:
        y = table.column(name)
        y.require_numeric()
        points = _points(x, y)
        values = []
        for k, v in enumerate(at):
            ctx.tick("resample", k, len(at))
            values.append(_to_float(_interpolate(points, v)))
        outside = values.count(None)
        if outside:
            report.warn("pipeline.no_extrapolation", f"'{name}': {outside} points outside the data are missing.")
        columns.append(Column.computed(name, "number", values, unit=y.unit, description=y.description))
    report.warn("pipeline.rows_renumbered", "Rows are now the resampling points (linear interpolation).")
    return Table(columns, list(range(1, len(at) + 1)))


def step_outliers(table, step, report, ctx, inputs):
    column = table.column(step["column"])
    column.require_numeric()
    present = sorted(_decimals(column))
    method = step["method"]
    threshold = Decimal(repr(step.get("threshold", {"iqr": 1.5, "zscore": 3.0, "mad": 3.5}[method])))
    if len(present) < 3:
        raise WorkerError("pipeline.no_values", "At least three values are needed to flag outliers.")
    if method == "iqr":
        q1, q3 = quantile(present, "0.25"), quantile(present, "0.75")
        reach = DEC.multiply(threshold, DEC.subtract(q3, q1))
        low, high = DEC.subtract(q1, reach), DEC.add(q3, reach)
    else:
        if method == "zscore":
            center, spread = mean(present), DEC.sqrt(variance(present, 1))
        else:
            center = quantile(present, "0.5")
            mad = quantile(sorted(abs(DEC.subtract(v, center)) for v in present), "0.5")
            spread = DEC.multiply(mad, Decimal("1.4826"))
        if spread == 0:
            raise WorkerError("pipeline.zero_variance", "The spread is zero; this method cannot flag outliers.")
        reach = DEC.multiply(threshold, spread)
        low, high = DEC.subtract(center, reach), DEC.add(center, reach)
    flags = []
    for i in range(table.rows):
        d = column.decimal(i)
        flags.append(None if d is None else not low <= d <= high)
    out = table.copy()
    _replace(out, Column.computed(step.get("flagColumn", f"outlier_{column.name}"), "boolean", flags))
    report.flagged["outlier"] = [table.row_ids[i] for i, f in enumerate(flags) if f]
    report.warn("pipeline.outlier_bounds",
                f"Values outside [{float(low)!r}, {float(high)!r}] are flagged, not removed.")
    return out


FUNCTIONS = {"filter": step_filter, "sort": step_sort, "select": step_select, "rename": step_rename,
             "derive": step_derive, "missing": step_missing, "duplicates": step_duplicates,
             "convert_unit": step_convert, "normalize": step_normalize, "aggregate": step_aggregate,
             "merge": step_merge, "resample": step_resample, "outliers": step_outliers}


def _drop_dangling_uncertainty(table, report):
    names = set(table.names())
    for k, c in enumerate(table.columns):
        if c.uncertainty and c.uncertainty.get("column") not in (None, *names):
            report.warn("pipeline.uncertainty_dropped",
                        f"'{c.name}' no longer has its uncertainty column '{c.uncertainty['column']}'.")
            table = table.copy()
            table.columns[k] = Column(c.name, c.type, c.values, c.texts, c.unit, c.description)
    return table


def run(table, config, ctx, inputs=None):
    """Returns (new table, per-step reports, platform sensitive)."""
    validate(config)
    reports, sensitive = [], False
    for index, step in enumerate(config["steps"]):
        enabled = step.get("enabled", True)
        entry = {"index": index, "op": step["op"], "enabled": enabled, "rowsIn": table.rows}
        if "id" in step:
            entry["id"] = step["id"]
        report = Report()
        if enabled:
            ctx.progress(f"step {index + 1}: {step['op']}", index, len(config["steps"]))
            try:
                table = FUNCTIONS[step["op"]](table, step, report, ctx, inputs or {})
                table.check_size()
                table = _drop_dangling_uncertainty(table, report)
            except WorkerError as error:
                if error.code != "cancelled":
                    error.details = {**(error.details or {}), "step": index, "op": step["op"]}
                raise
        entry["rowsOut"] = table.rows
        entry["warnings"] = report.warnings
        entry["removed"], entry["flagged"], entry["filled"] = report.removed, report.flagged, report.filled
        if hasattr(report, "groups"):
            entry["groups"] = report.groups
        sensitive = sensitive or report.platform_sensitive
        reports.append(entry)
    return table, reports, sensitive


def canonical_config(config):
    return json.dumps(config, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
