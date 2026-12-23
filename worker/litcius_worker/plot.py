"""Plot configurations: validation and reduction of the data to drawing primitives.

Both renderers (Matplotlib and PGFPlots) draw the same primitives, so their numbers agree.
"""

import math
import re
import textwrap
from decimal import Decimal

import numpy
from scipy import stats

from . import analysis, fit, texts
from .errors import WorkerError
from .pipeline import check_rule, quantile
from .table import _quote, format_value, ranges

SCHEMA_VERSION = "1.0"
MAX_POINTS = 200_000
PALETTE = ["#0072b2", "#d55e00", "#009e73", "#cc79a7", "#e69f00", "#56b4e9", "#000000", "#f0e442"]
COLORMAPS = ["viridis", "cividis", "gray", "coolwarm"]
# A density's empty bins are blank, so every colour of its map must show on white.
DENSITY_COLORMAPS = ["viridis", "cividis"]
DEFAULT_BINS = 200
DENSITY_LABEL_SCALE = 0.8  # of the figure font size
FIT_MODELS = ["linear", "polynomial", "exponential", "logarithmic", "power", "custom"]

_s = {"type": "string", "minLength": 1, "maxLength": 500}
_b = {"type": "boolean"}
_n = {"type": "number"}


def _e(*values):
    return {"enum": list(values)}


def _o(required, **properties):
    return {"type": "object", "required": required, "additionalProperties": False, "properties": properties}


def _a(items, low=0, high=200):
    return {"type": "array", "items": items, "minItems": low, "maxItems": high}


def _int(low, high):
    return {"type": "integer", "minimum": low, "maximum": high}


def _num(low, high):
    return {"type": "number", "minimum": low, "maximum": high}


STYLE = _o([], color={"type": "string", "minLength": 7, "maxLength": 7},
           lineStyle=_e("solid", "dashed", "dotted", "dashdot", "none"), lineWidth=_num(0.1, 20),
           marker=_e("circle", "square", "triangle", "diamond", "cross", "plus", "none"),
           markerSize=_num(0.5, 40), alpha=_num(0.0, 1.0))
COMMON = {"data": _s, "label": _s, "style": STYLE}
XY = {"x": _s, "y": _s}
FIT = {**XY, "model": _e(*FIT_MODELS), "degree": _int(1, 20), "expression": _s,
       "parameters": _a(_o(["name"], name=_s, start=_n, min=_n, max=_n), 0, 20),
       "weights": _o(["kind"], kind=_e("sigma", "weight"), column=_s, constant=_s,
                     sigma=_e("absolute", "relative"), fromUncertainty=_b),
       "missing": _e("error", "exclude")}

# type -> (required, properties)
SERIES = {
    "line": (["x", "y"], XY), "scatter": (["x", "y"], XY),
    "errorbar": (["x", "y"], {**XY, "xError": _s, "yError": _s}),
    "density": (["x", "y"], {**XY, "bins": _int(10, 500), "binsY": _int(10, 500), "scale": _e("linear", "log"),
                             "colormap": _e(*DENSITY_COLORMAPS)}),
    "bar": (["x", "y"], {**XY, "yError": _s}),
    "histogram": (["column"], {"column": _s, "bins": _int(1, 10000), "density": _b}),
    "box": ([], {"columns": _a(_s, 1, 100), "column": _s, "group": _s}),
    "heatmap": (["x", "y", "z"], {**XY, "z": _s, "colormap": _e(*COLORMAPS)}),
    "contour": (["x", "y", "z"], {**XY, "z": _s, "levels": _a(_n, 1, 100), "levelCount": _int(1, 100),
                                  "colormap": _e(*COLORMAPS)}),
    "fit": (["x", "y", "model"], {**FIT, "band": _e("none", "confidence", "prediction"),
                                  "level": _num(0.5, 0.9999), "points": _b}),
    "residuals": (["x", "y", "model"], {**FIT, "against": _e("x", "fitted")}),
}

AXIS = _o([], label=_s, unit=_s, scale=_e("linear", "log"), min=_n, max=_n)
PANEL = {"row": _int(0, 5), "column": _int(0, 5), "rowSpan": _int(1, 6), "columnSpan": _int(1, 6), "title": _s,
         "x": AXIS, "y": AXIS, "grid": _b, "colorbarLabel": _s,
         "legend": _e("none", "best", "upper left", "upper right", "lower left", "lower right"),
         "annotations": _a(_o(["x", "y", "text"], x=_n, y=_n, text=_s), 0, 100)}
TOP = {"schemaVersion": _e(SCHEMA_VERSION),
       "size": _o(["width", "height"], width=_num(20, 600), height=_num(20, 600)), "dpi": _int(50, 1200),
       "font": _o([], family=_s, file=_s, size=_num(4, 48)),
       "layout": _o([], rows=_int(1, 6), columns=_int(1, 6)),
       "nonPositiveOnLog": _e("error", "exclude")}


def schema():
    variants = []
    for kind, (required, properties) in SERIES.items():
        variants.append(_o(["type", "data", *required], type={"const": kind}, **COMMON, **properties))
    panel = _o(["series"], **PANEL, series=_a({"oneOf": variants}, 1, 50))
    return {"$schema": "https://json-schema.org/draft/2020-12/schema", "$id": "urn:litcius:worker:v1:plot",
            "title": "Plot configuration", **_o(["schemaVersion", "panels"], **TOP, panels=_a(panel, 1, 36))}


def invalid(message):
    return WorkerError("plot.invalid", message)


def validate(config):
    if not isinstance(config, dict) or config.get("schemaVersion") != SCHEMA_VERSION:
        raise invalid(f"A plot needs schemaVersion \"{SCHEMA_VERSION}\".")
    panels = config.get("panels")
    if set(config) - set(TOP) - {"panels"} or not isinstance(panels, list) or not 1 <= len(panels) <= 36:
        raise invalid("Unknown top-level keys, or 'panels' is not a list of 1 to 36 panels.")
    for key, value in config.items():
        if key != "panels":
            check_rule(value, TOP[key], key, "plot.invalid")
    layout = config.get("layout", {})
    rows, columns = layout.get("rows", 1), layout.get("columns", 1)
    used = set()
    for i, panel in enumerate(panels):
        where = f"panels[{i}]"
        if not isinstance(panel, dict) or not isinstance(panel.get("series"), list) \
                or not 1 <= len(panel["series"]) <= 50 or set(panel) - set(PANEL) - {"series"}:
            raise invalid(f"{where}: needs a list 'series' and only known keys.")
        for key, value in panel.items():
            if key != "series":
                check_rule(value, PANEL[key], f"{where}.{key}", "plot.invalid")
        cells = {(r, c) for r in range(panel.get("row", 0), panel.get("row", 0) + panel.get("rowSpan", 1))
                 for c in range(panel.get("column", 0), panel.get("column", 0) + panel.get("columnSpan", 1))}
        if any(r >= rows or c >= columns for r, c in cells) or cells & used:
            raise invalid(f"{where}: outside the layout or overlapping another panel.")
        used |= cells
        for axis in ("x", "y"):
            spec = panel.get(axis, {})
            low, high = spec.get("min"), spec.get("max")
            if low is not None and high is not None and not low < high:
                raise invalid(f"{where}.{axis}: min must be below max.")
            if spec.get("scale") == "log" and any(v is not None and v <= 0 for v in (low, high)):
                raise invalid(f"{where}.{axis}: limits of a log axis must be positive.")
        for j, series in enumerate(panel["series"]):
            if not isinstance(series, dict) or series.get("type") not in SERIES:
                raise invalid(f"{where}.series[{j}]: unknown series type.")
            required, properties = SERIES[series["type"]]
            check_rule(series, _o(["type", "data", *required], type=_s, **COMMON, **properties),
                       f"{where}.series[{j}]", "plot.invalid")
            color = series.get("style", {}).get("color")
            if color is not None and not re.fullmatch("#[0-9a-fA-F]{6}", color):
                raise invalid("A colour is written #rrggbb.")


def unit_text(unit):
    """'deg^-1' with the exponent as a superscript."""
    return re.sub(r"\^\{?(-?[0-9]+)\}?", r"$^{\1}$", unit)


class Panel:
    def __init__(self, spec, config):
        self.spec = spec
        self.policy = config.get("nonPositiveOnLog", "error")
        self.log = {a: spec.get(a, {}).get("scale") == "log" for a in "xy"}
        self.primitives = []
        self.ticks = None
        self.units = {"x": {}, "y": {}}
        self.names = {"x": [], "y": []}
        self.colorbar = None

    def add(self, kind, **values):
        self.primitives.append({"kind": kind, **values})

    def use(self, axis, column, name=None):
        if column is not None and column.unit is not None:
            self.units[axis][column.unit] = column.name
        label = name or (column.name if column is not None else None)
        if label and label not in self.names[axis]:
            self.names[axis].append(label)

    def axis_label(self, axis):
        spec = self.spec.get(axis, {})
        found = set(self.units[axis])
        if "unit" in spec:
            found.add(spec["unit"])
        if len(found) > 1:
            raise WorkerError("plot.unit_mismatch", f"The {axis} axis mixes the units {', '.join(sorted(found))}.",
                              {"axis": axis, "units": sorted(found)})
        label = spec.get("label", ", ".join(self.names[axis][:3]))
        unit = next(iter(found), None)
        return f"{label} ({unit_text(unit)})" if unit and unit != "1" else label


class SeriesData:
    """Rows of one series that can be drawn, with a count of every row that cannot."""

    def __init__(self, panel, table, names, axes, text=()):
        self.table = table
        self.columns = [table.column(n) for n in names]
        series = []
        for column, name in zip(self.columns, names, strict=True):
            if name in text:
                series.append(column.texts)
            else:
                analysis._column_values(column)
                series.append(column.values)
        missing, infinite, nonpositive, keep = [], [], [], []
        for i in range(table.rows):
            row = [s[i] for s in series]
            if any(v is None for v in row):
                missing.append(table.row_ids[i])
            elif any(isinstance(v, float) and not math.isfinite(v) for v in row):
                infinite.append(table.row_ids[i])
            elif any(a in "xy" and panel.log[a] and not isinstance(v, str) and v <= 0
                     for v, a in zip(row, axes, strict=True)):
                nonpositive.append(table.row_ids[i])
            else:
                keep.append(i)
        if nonpositive and panel.policy == "error":
            raise WorkerError("plot.non_positive_on_log",
                              f"{len(nonpositive)} points are zero or negative on a log axis; set "
                              "nonPositiveOnLog to 'exclude' or use a linear axis.",
                              {"count": len(nonpositive), "rows": ranges(nonpositive)[:100]})
        self.keep = keep
        self.rows = [table.row_ids[i] for i in keep]
        self.dropped = {}
        for reason, ids in (("missing", missing), ("nonFinite", infinite), ("nonPositiveOnLog", nonpositive)):
            if ids:
                self.dropped[reason] = {"count": len(ids), "ranges": ranges(ids)[:1000]}

    def values(self, k):
        return [float(self.columns[k].values[i]) for i in self.keep]

    def texts(self, k):
        return [self.columns[k].texts[i] for i in self.keep]


class Scene:
    def __init__(self, config, tables, ctx):
        self.config, self.tables, self.ctx = config, tables, ctx
        self.panels, self.report, self.rows, self.warnings, self.fits = [], [], [], [], []
        self.points = 0
        self.density = []  # how each density series was binned

    def warn(self, code, **fields):
        self.warnings.append(texts.warning(code, **fields))

    def record(self, p, s, kind, element, row=None, **values):
        """One line of the plotted-data CSV."""
        self.points += 1
        if self.points > MAX_POINTS:
            details = {"maxPoints": MAX_POINTS}
            axes = self.config["panels"][p]
            if kind in ("scatter", "line") and not any(axes.get(a, {}).get("scale") == "log" for a in "xy"):
                # Offered to the user, never chosen for them.
                details.update(suggest="density", panel=p, series=s)
            raise WorkerError("limit.plot", "The figure has too many points.", details)
        self.ctx.tick("data", self.points)
        self.rows.append({"panel": p + 1, "series": s + 1, "type": kind, "element": element, "row": row, **values})

    def csv(self):
        keys = ["panel", "series", "type", "element", "row", "x", "y", "xError", "yError", "lower", "upper", "z"]
        if self.density:
            keys += ["xLow", "xHigh", "yLow", "yHigh", "count"]
        yield (",".join(keys) + "\n").encode()
        for entry in self.rows:
            cells = [entry.get(k) for k in keys]
            yield (",".join(_quote(None if v is None else v if isinstance(v, str) else format_value(v))
                            for v in cells) + "\n").encode()

    def build(self):
        for p, spec in enumerate(self.config["panels"]):
            panel = Panel(spec, self.config)
            color = 0
            for s, series in enumerate(spec["series"]):
                self.ctx.progress("series", s, len(spec["series"]))
                if series["data"] not in self.tables:
                    raise invalid(f"No dataset named '{series['data']}' was supplied.")
                table = self.tables[series["data"]]
                style = dict(series.get("style", {}))
                style.setdefault("color", PALETTE[color % len(PALETTE)])
                color += 1
                entry = {"panel": p + 1, "series": s + 1, "type": series["type"], "plotted": 0, "dropped": {}}
                getattr(self, "_" + series["type"])(panel, table, series, style, entry, p, s)
                self.report.append(entry)
            self._finish(panel, p)
            self.panels.append(panel)
        return self

    def _xy(self, panel, table, series, entry, extra=()):
        names = [series["x"], series["y"], *extra]
        data = SeriesData(panel, table, names, ["x", "y", *(["e"] * len(extra))])
        panel.use("x", data.columns[0])
        panel.use("y", data.columns[1])
        entry["plotted"], entry["dropped"] = len(data.keep), data.dropped
        return data

    def _line(self, panel, table, series, style, entry, p, s, kind="line"):
        data = self._xy(panel, table, series, entry)
        x, y = data.values(0), data.values(1)
        for row, a, b in zip(data.rows, data.texts(0), data.texts(1), strict=True):
            self.record(p, s, kind, "point", row, x=a, y=b)
        defaults = {"lineStyle": "solid", "marker": "none"} if kind == "line" else \
            {"lineStyle": "none", "marker": "circle"}
        panel.add("line", x=x, y=y, style={**defaults, **style}, label=series.get("label"))

    def _scatter(self, panel, table, series, style, entry, p, s):
        self._line(panel, table, series, style, entry, p, s, "scatter")

    def _errorbar(self, panel, table, series, style, entry, p, s):
        errors = {}
        for axis in ("x", "y"):
            name = series.get(f"{axis}Error")
            uncertainty = table.column(series[axis]).uncertainty
            if name is None and uncertainty:
                name = uncertainty.get("column")
                if name is None:
                    errors[axis] = float(uncertainty["constant"])
            if name is not None:
                errors[axis] = name
        if not errors:
            raise invalid("An errorbar series needs xError, yError or a column with an uncertainty.")
        extra = [v for v in errors.values() if isinstance(v, str)]
        data = self._xy(panel, table, series, entry, extra)
        sizes = {}
        for axis, value in errors.items():
            if isinstance(value, str):
                k = 2 + extra.index(value)
                unit, own = data.columns[k].unit, data.columns["xy".index(axis)].unit
                if unit is not None and own is not None and unit != own:
                    raise WorkerError("plot.unit_mismatch", f"'{value}' is not in the unit of its values.")
                sizes[axis] = data.values(k)
            else:
                sizes[axis] = [value] * len(data.keep)
            if any(v < 0 for v in sizes[axis]):
                raise invalid("Error bar sizes cannot be negative.")
        x, y = data.values(0), data.values(1)
        for axis, values in (("x", x), ("y", y)):
            if panel.log[axis] and axis in sizes:
                cut = sum(v - e <= 0 for v, e in zip(values, sizes[axis], strict=True))
                if cut:
                    self.warn("plot.error_bar_cut", count=cut, axis=axis)
        for k, row in enumerate(data.rows):
            self.record(p, s, "errorbar", "point", row, x=x[k], y=y[k],
                        xError=sizes["x"][k] if "x" in sizes else None,
                        yError=sizes["y"][k] if "y" in sizes else None)
        panel.add("errorbar", x=x, y=y, xerr=sizes.get("x"), yerr=sizes.get("y"),
                  style={"marker": "circle", "lineStyle": "none", **style}, label=series.get("label"))

    def _bar(self, panel, table, series, style, entry, p, s):
        categorical = table.column(series["x"]).type in ("text", "boolean")
        names = [series["x"], series["y"]] + ([series["yError"]] if "yError" in series else [])
        data = SeriesData(panel, table, names, ["x", "y", "e"][:len(names)], text=[series["x"]] if categorical else [])
        panel.use("x", data.columns[0])
        panel.use("y", data.columns[1])
        entry["plotted"], entry["dropped"] = len(data.keep), data.dropped
        others = sum(q["type"] == "bar" for q in panel.spec["series"])
        index = sum(q["type"] == "bar" for q in panel.spec["series"][:s])
        if categorical:
            if panel.log["x"]:
                raise invalid("A categorical axis cannot be logarithmic.")
            labels = panel.ticks or []
            positions = []
            for text in data.texts(0):
                if text not in labels:
                    labels.append(text)
                positions.append(float(labels.index(text)))
            panel.ticks, spacing = labels, 1.0
        else:
            positions = data.values(0)
            steps = numpy.diff(numpy.unique(positions))
            spacing = float(steps.min()) if len(steps) else 1.0
        if len(set(positions)) != len(positions):
            raise invalid("A bar series has repeated x values; aggregate the data first.")
        width = 0.8 * spacing / others
        centers = [v - 0.4 * spacing + width * (index + 0.5) for v in positions]
        if panel.log["x"] and any(c - width / 2 <= 0 for c in centers):
            raise invalid("Bars do not fit on a log x axis; use a linear one.")
        heights = data.values(1)
        errors = data.values(2) if len(names) == 3 else None
        for k, row in enumerate(data.rows):
            self.record(p, s, "bar", "point", row, x=data.texts(0)[k], y=data.texts(1)[k],
                        yError=None if errors is None else errors[k])
        panel.add("bars", left=[c - width / 2 for c in centers], right=[c + width / 2 for c in centers],
                  height=heights, yerr=errors, style=style, label=series.get("label"))

    def _histogram(self, panel, table, series, style, entry, p, s):
        data = SeriesData(panel, table, [series["column"]], ["x"])
        panel.use("x", data.columns[0])
        panel.use("y", None, "density" if series.get("density") else "count")
        entry["plotted"], entry["dropped"] = len(data.keep), data.dropped
        values = numpy.array(data.values(0))
        if not len(values):
            raise WorkerError("plot.no_data", "There is nothing to count.")
        bins = series.get("bins", min(1000, max(1, int(numpy.ceil(numpy.log2(len(values)) + 1)))))
        if panel.log["x"]:
            edges = numpy.geomspace(values.min(), values.max() if values.max() > values.min() else
                                    values.min() * 10, bins + 1)
            edges[0], edges[-1] = values.min(), max(edges[-1], values.max())
            heights, edges = numpy.histogram(values, edges, density=series.get("density", False))
        else:
            heights, edges = numpy.histogram(values, bins, density=series.get("density", False))
        for k, height in enumerate(heights):
            self.record(p, s, "histogram", "bin", lower=float(edges[k]), upper=float(edges[k + 1]), y=float(height))
        entry["bins"] = bins
        panel.add("bars", left=[float(v) for v in edges[:-1]], right=[float(v) for v in edges[1:]],
                  height=[float(v) for v in heights], yerr=None, style=style, label=series.get("label"))

    def _box(self, panel, table, series, style, entry, p, s):
        if ("columns" in series) == ("column" in series) or ("group" in series and "column" not in series):
            raise invalid("A box series has 'columns', or 'column' with an optional 'group'.")
        samples = []
        if "columns" in series:
            for name in series["columns"]:
                data = SeriesData(panel, table, [name], ["y"])
                panel.use("y", data.columns[0])
                samples.append((name, data.values(0), data.rows))
                for reason, info in data.dropped.items():
                    entry["dropped"][f"{name}: {reason}"] = info
        else:
            group = series.get("group")
            names = [series["column"]] + ([group] if group else [])
            data = SeriesData(panel, table, names, ["y", "e"][:len(names)], text=[group] if group else [])
            panel.use("y", data.columns[0])
            entry["dropped"] = data.dropped
            split = {}
            labels = data.texts(1) if group else [series["column"]] * len(data.keep)
            for label, value, row in zip(labels, data.values(0), data.rows, strict=True):
                split.setdefault(label, []).append((value, row))
            samples = [(k, [v for v, _ in items], [r for _, r in items]) for k, items in split.items()]
        if len(samples) > 100:
            raise invalid("Too many groups for a box plot.")
        if panel.ticks is not None:
            raise invalid("Only one categorical series fits on a panel besides bars.")
        panel.ticks = [name for name, _, _ in samples]
        boxes = []
        for position, (name, values, rows) in enumerate(samples):
            if not values:
                raise WorkerError("plot.no_data", f"'{name}' has no values.")
            entry["plotted"] += len(values)
            ordered = sorted(Decimal(repr(v)) for v in values)
            q1, median, q3 = (float(quantile(ordered, q)) for q in ("0.25", "0.5", "0.75"))
            reach = 1.5 * (q3 - q1)
            inside = [v for v in values if q1 - reach <= v <= q3 + reach]
            low, high = min(inside), max(inside)
            outliers = [(v, r) for v, r in zip(values, rows, strict=True) if not low <= v <= high]
            boxes.append((position, q1, median, q3, low, high, [v for v, _ in outliers]))
            for key, value in (("min", low), ("q1", q1), ("median", median), ("q3", q3), ("max", high)):
                self.record(p, s, "box", key, x=name, y=value)
            for value, row in outliers:
                self.record(p, s, "box", "outlier", row, x=name, y=value)
        entry["boxDefinition"] = "quartiles of type 7; whiskers to the last point within 1.5 IQR"
        panel.add("boxes", boxes=boxes, style=style, label=series.get("label"))

    def _density(self, panel, table, series, style, entry, p, s):
        """Counts per bin over all rows. Every row is binned or reported; none is sampled."""
        if panel.log["x"] or panel.log["y"]:
            raise WorkerError("plot.density_log_axis", "A density series needs linear axes.")
        if panel.colorbar is not None:
            raise WorkerError("plot.density_conflict", "A panel has one heatmap, contour or density series.")
        columns = [table.column(series[a]) for a in "xy"]
        for column in columns:
            analysis._column_values(column)
        x, y = (numpy.array(c.values, dtype=float) for c in columns)  # None becomes NaN
        self.ctx.check()
        missing = numpy.isnan(x) | numpy.isnan(y)
        infinite = ~missing & (numpy.isinf(x) | numpy.isinf(y))
        finite = ~missing & ~infinite
        row_ids = numpy.asarray(table.row_ids)
        for reason, mask in (("missing", missing), ("nonFinite", infinite)):
            if mask.any():
                entry["dropped"][reason] = {"count": int(mask.sum()),
                                            "ranges": ranges(row_ids[mask].tolist())[:1000]}
        if not finite.any():
            raise WorkerError("plot.no_data", "There is no row with both values.")
        edges, inside = [], finite.copy()
        for axis, values in (("x", x), ("y", y)):
            spec = panel.spec.get(axis, {})
            # The bins span the axis limits where given, else the data.
            low = float(spec["min"] if "min" in spec else values[finite].min())
            high = float(spec["max"] if "max" in spec else values[finite].max())
            if low == high and "min" not in spec and "max" not in spec:
                low, high = low - 0.5, high + 0.5
            count = series.get("bins", DEFAULT_BINS)
            count = series.get("binsY", count) if axis == "y" else count
            with numpy.errstate(all="ignore"):
                cuts = low + (high - low) * (numpy.arange(count + 1) / count)
            cuts[-1] = high
            if not (numpy.isfinite(cuts).all() and (numpy.diff(cuts) > 0).all()):
                raise invalid(f"The {axis} range cannot be divided into {count} bins; set other limits.")
            edges.append(cuts)
            inside &= (values >= low) & (values <= high)
        outside = finite & ~inside
        if outside.any():
            entry["outOfRange"] = {"count": int(outside.sum()),
                                   "ranges": ranges(row_ids[outside].tolist())[:1000]}
            self.warn("plot.out_of_range", count=int(outside.sum()), series=s + 1, panel=p + 1)
        drawn = int(inside.sum())
        if not drawn:
            raise WorkerError("plot.no_data", "No row lies within the axis limits.")
        # A bin holds low <= value < high; the last one also its upper edge.
        index = [numpy.minimum(numpy.searchsorted(cuts, values[inside], side="right") - 1, len(cuts) - 2)
                 for cuts, values in zip(edges, (x, y), strict=True)]
        nx, ny = len(edges[0]) - 1, len(edges[1]) - 1
        counts = numpy.bincount(index[1] * nx + index[0], minlength=nx * ny).reshape(ny, nx)
        xs, ys = (cuts.tolist() for cuts in edges)
        for j, i in zip(*(k.tolist() for k in numpy.nonzero(counts)), strict=True):
            self.ctx.tick("data", len(self.rows))
            # Bins are not points: they do not count against the point limit.
            self.rows.append({"panel": p + 1, "series": s + 1, "type": "density", "element": "bin",
                              "x": (xs[i] + xs[i + 1]) / 2, "y": (ys[j] + ys[j + 1]) / 2,
                              "xLow": xs[i], "xHigh": xs[i + 1], "yLow": ys[j], "yHigh": ys[j + 1],
                              "count": int(counts[j, i])})
        panel.use("x", columns[0])
        panel.use("y", columns[1])
        scale = series.get("scale", "log")
        size = [(xs[-1] - xs[0]) / nx, (ys[-1] - ys[0]) / ny]
        high = int(counts.max())
        entry["plotted"] = drawn
        entry["density"] = {"bins": [nx, ny], "binSize": size, "x": [xs[0], xs[-1]], "y": [ys[0], ys[-1]],
                            "scale": scale, "maxCount": high, "outside": int(outside.sum())}
        self.density.append({"panel": p + 1, "series": s + 1, "n": drawn, **entry["density"],
                             "missing": int(missing.sum()), "nonFinite": int(infinite.sum())})
        # The figure itself says what its colours are.
        widths = " \u00d7 ".join(
            f"{v:,.4g}" + (f" {unit_text(c.unit)}" if c.unit and c.unit != "1" else "")
            for v, c in zip(size, columns, strict=True))
        title = panel.spec.get("colorbarLabel", "density: points per bin")
        facts = [f"{scale} scale, n = {drawn:,}", f"bin {widths}"]
        absent = [f"{n:,} {what}" for n, what in (
            (int(missing.sum()), "missing"), (int(infinite.sum()), "not finite"),
            (int(outside.sum()), "outside axes")) if n]
        if absent:
            facts.append("not shown: " + ", ".join(absent))
        # The label runs along the colour bar, so its lines must be shorter than the panel is high.
        height = self.config.get("size", {}).get("height", 90) * panel.spec.get("rowSpan", 1) \
            / self.config.get("layout", {}).get("rows", 1)
        letter = self.config.get("font", {}).get("size", 9) * DENSITY_LABEL_SCALE * 0.21  # mm per character
        width = max(12, int(height * 0.7 / letter))
        label = "\n".join(line if "$" in line else textwrap.fill(line, width, break_long_words=False)
                          for line in (title, *facts))
        panel.colorbar = {"map": series.get("colormap", "viridis"), "low": 0, "high": high, "label": label}
        panel.add("density", xedges=xs, yedges=ys, log=scale == "log",
                  z=numpy.where(counts == 0, numpy.nan, counts))

    def _grid(self, panel, table, series, entry, p, s):
        names = [series["x"], series["y"], series["z"]]
        data = SeriesData(panel, table, names, ["x", "y", "z"])
        panel.use("x", data.columns[0])
        panel.use("y", data.columns[1])
        entry["plotted"], entry["dropped"] = len(data.keep), data.dropped
        x, y, z = data.values(0), data.values(1), data.values(2)
        xs, ys = sorted(set(x)), sorted(set(y))
        if len(xs) < 2 or len(ys) < 2:
            raise WorkerError("plot.no_data", "A grid needs at least two distinct x and y values.")
        if len(xs) * len(ys) > 250_000:
            raise WorkerError("limit.plot", "The grid is too large.", {"maxCells": 250_000})
        grid = numpy.full((len(ys), len(xs)), numpy.nan)
        ix, iy = {v: k for k, v in enumerate(xs)}, {v: k for k, v in enumerate(ys)}
        for a, b, c in zip(x, y, z, strict=True):
            if not math.isnan(grid[iy[b], ix[a]]):
                raise invalid("Several rows fall on one grid point; aggregate the data first.")
            grid[iy[b], ix[a]] = c
        holes = int(numpy.isnan(grid).sum())
        if holes:
            self.warn("plot.empty_cells", count=holes)
        for row, a, b, c in zip(data.rows, x, y, z, strict=True):
            self.record(p, s, series["type"], "cell", row, x=a, y=b, z=c)
        if panel.colorbar is not None:
            code = "plot.density_conflict" if any(q["kind"] == "density" for q in panel.primitives) else "plot.invalid"
            raise WorkerError(code, "A panel has one heatmap, contour or density series.")
        column = data.columns[2]
        label = panel.spec.get("colorbarLabel", column.name)
        if column.unit and column.unit != "1":
            label += f" ({unit_text(column.unit)})"
        panel.colorbar = {"map": series.get("colormap", "viridis"), "low": min(z), "high": max(z), "label": label}
        return xs, ys, grid

    def _heatmap(self, panel, table, series, style, entry, p, s):
        xs, ys, grid = self._grid(panel, table, series, entry, p, s)

        def edges(centers, log):
            c = numpy.log(centers) if log else numpy.array(centers)
            middle = (c[:-1] + c[1:]) / 2
            out = numpy.concatenate([[2 * c[0] - middle[0]], middle, [2 * c[-1] - middle[-1]]])
            return [float(v) for v in (numpy.exp(out) if log else out)]

        panel.add("mesh", xedges=edges(xs, panel.log["x"]), yedges=edges(ys, panel.log["y"]), z=grid.tolist())

    def _contour(self, panel, table, series, style, entry, p, s):
        import contourpy

        xs, ys, grid = self._grid(panel, table, series, entry, p, s)
        bar = panel.colorbar
        if "levels" in series:
            levels = sorted(series["levels"])
        else:
            count = series.get("levelCount", 8)
            levels = [bar["low"] + (bar["high"] - bar["low"]) * (k + 1) / (count + 1) for k in range(count)]
        generator = contourpy.contour_generator(xs, ys, numpy.ma.masked_invalid(grid))
        lines = []
        for level in levels:
            self.ctx.check()
            for line in generator.lines(level):
                lines.append((level, [float(v) for v in line[:, 0]], [float(v) for v in line[:, 1]]))
        if not lines:
            self.warn("plot.no_contours")
        entry["levels"] = levels
        panel.add("contour", lines=lines, style=style)

    def _model(self, table, series):
        params = {k: series[k] for k in ("x", "y", "degree", "expression", "parameters", "weights", "missing")
                  if k in series}
        params.setdefault("missing", "error")
        model = series["model"]
        if model in ("linear", "polynomial"):
            params["model"] = model
            result, residuals = analysis.regression(table, params, self.ctx)
            beta = numpy.array([c["estimate"] for c in result["coefficients"]])
            degree = params["degree"] if model == "polynomial" else 1

            def predict(x):
                design = numpy.vander(x, degree + 1, increasing=True)
                return design @ beta, design
        else:
            params["model"] = model
            result, residuals, function = fit.fit(table, params, self.ctx)

            def predict(x):
                return function({series["x"]: x}, len(x))
        if model == "custom" and result["x"] != [series["x"]]:
            raise invalid("A plotted model has one predictor.")
        return result, residuals, predict

    def _fit(self, panel, table, series, style, entry, p, s):
        result, residuals, predict = self._model(table, series)
        x_column, y_column = table.column(series["x"]), table.column(series["y"])
        panel.use("x", x_column)
        panel.use("y", y_column)
        index = {row: i for i, row in enumerate(table.row_ids)}
        rows = [index[r] for r in residuals.row_ids]
        x = numpy.array([float(x_column.values[i]) for i in rows])
        y = numpy.array([float(y_column.values[i]) for i in rows])
        for axis, values in (("x", x), ("y", y)):
            if panel.log[axis] and numpy.any(values <= 0):
                raise WorkerError("plot.non_positive_on_log", "A fitted series has non-positive values on a log "
                                  "axis; filter the data before fitting.")
        excluded = result["excludedRows"]
        if excluded:
            entry["dropped"]["missing"] = {"count": sum(b - a + 1 for a, b in excluded), "ranges": excluded[:1000]}
        entry["plotted"] = len(x)
        grid = numpy.geomspace(x.min(), x.max(), 200) if panel.log["x"] else numpy.linspace(x.min(), x.max(), 200)
        curve, gradient = predict(grid)
        if not numpy.all(numpy.isfinite(curve)):
            raise WorkerError("plot.no_data", "The fitted curve is not finite over the range of the data.")
        band = series.get("band", "none")
        if band != "none":
            level = series.get("level", 0.95)
            variance = numpy.einsum("ij,jk,ik->i", gradient, numpy.array(result["covariance"]), gradient)
            if band == "prediction":
                if result["weights"]["kind"] != "none":
                    raise invalid("A prediction band needs an unweighted fit (one error variance).")
                variance = variance + result["residualStandardDeviation"] ** 2
            absolute = result["weights"].get("sigma") == "absolute"
            reference = stats.norm if absolute else stats.t(result["degreesOfFreedom"])
            half = reference.ppf(0.5 + level / 2) * numpy.sqrt(numpy.maximum(variance, 0))
            low, high = curve - half, curve + half
            if panel.log["y"] and numpy.any(low <= 0):
                if panel.policy == "error":
                    raise WorkerError("plot.non_positive_on_log", "The band reaches zero or below on the log axis.")
                self.warn("plot.band_cut")
                low = numpy.where(low > 0, low, curve)
            panel.add("band", x=grid.tolist(), low=low.tolist(), high=high.tolist(), style=style)
            entry["band"] = {"kind": band, "level": level, "pointwise": True}
        for k in range(len(grid)):
            self.record(p, s, "fit", "curve", x=float(grid[k]), y=float(curve[k]),
                        lower=float(low[k]) if band != "none" else None,
                        upper=float(high[k]) if band != "none" else None)
        label = series.get("label")
        panel.add("line", x=grid.tolist(), y=curve.tolist(), label=label,
                  style={"lineStyle": "solid", "marker": "none", **style})
        if series.get("points", True):
            for row, a, b in zip(residuals.row_ids, x, y, strict=True):
                self.record(p, s, "fit", "point", row, x=float(a), y=float(b))
            panel.add("line", x=x.tolist(), y=y.tolist(), label=None,
                      style={**style, "lineStyle": "none", "marker": style.get("marker", "circle")})
        self.fits.append({"panel": p + 1, "series": s + 1, "coefficients": result["coefficients"],
                          "n": result["n"], "warnings": result["warnings"]})

    def _residuals(self, panel, table, series, style, entry, p, s):
        result, residuals, _ = self._model(table, series)
        against = series.get("against", "x")
        horizontal = residuals.columns[0] if against == "x" else residuals.column("fitted")
        panel.use("x", horizontal, None if against == "x" else f"fitted {series['y']}")
        panel.use("y", table.column(series["y"]), "residual")
        x = [float(v) for v in horizontal.values]
        r = [float(v) for v in residuals.column("residual").values]
        if panel.log["y"] or panel.log["x"] and min(x) <= 0:
            raise invalid("Residual plots need linear axes for values that are not positive.")
        excluded = result["excludedRows"]
        if excluded:
            entry["dropped"]["missing"] = {"count": sum(b - a + 1 for a, b in excluded), "ranges": excluded[:1000]}
        entry["plotted"] = len(x)
        for row, a, b in zip(residuals.row_ids, x, r, strict=True):
            self.record(p, s, "residuals", "point", row, x=a, y=b)
        panel.add("zero", span=(min(x), max(x)))
        panel.add("line", x=x, y=r, label=series.get("label"),
                  style={**style, "lineStyle": "none", "marker": style.get("marker", "circle")})

    def _finish(self, panel, p):
        """Count what falls outside stated axis limits; it stays in the data and is clipped."""
        limits = {a: (panel.spec.get(a, {}).get("min"), panel.spec.get(a, {}).get("max")) for a in "xy"}
        if all(v is None for pair in limits.values() for v in pair):
            return
        for entry in (e for e in self.report if e["panel"] == p + 1):
            outside = []
            for row in self.rows:
                if row["panel"] != p + 1 or row["series"] != entry["series"] or row["element"] in ("curve", "bin"):
                    continue
                for axis, (low, high) in limits.items():
                    value = row.get(axis)
                    try:
                        value = float(value)
                    except (TypeError, ValueError):
                        continue
                    if low is not None and value < low or high is not None and value > high:
                        outside.append(row["row"])
                        break
            if outside and "density" not in entry:  # a density reports its own
                entry["outOfRange"] = {"count": len(outside),
                                       "ranges": ranges(r for r in outside if r is not None)[:1000]}
                self.warn("plot.out_of_range", count=len(outside), series=entry["series"], panel=p + 1)

