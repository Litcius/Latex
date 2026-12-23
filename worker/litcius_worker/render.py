"""Matplotlib and PGFPlots renderings of a plot scene."""

import hashlib
import io
import math
import os
import warnings

import matplotlib
import matplotlib.font_manager
from matplotlib.backends.backend_agg import FigureCanvasAgg  # noqa: F401
from matplotlib.backends.backend_pdf import FigureCanvasPdf  # noqa: F401
from matplotlib.backends.backend_svg import FigureCanvasSVG  # noqa: F401
from matplotlib.figure import Figure
from matplotlib.ft2font import FT2Font

from .texts import warning as text_warning
from .errors import WorkerError
from .plot import DENSITY_LABEL_SCALE
from .text import for_matplotlib, for_tex

DEFAULT_FONT = "DejaVu Sans"
# TrueType fonts with Hangul that the three systems commonly have.
FALLBACKS = ["NanumGothic", "Malgun Gothic", "AppleGothic", "Noto Sans KR", "Noto Sans CJK KR"]
MARKERS = {"circle": ("o", "*"), "square": ("s", "square*"), "triangle": ("^", "triangle*"),
           "diamond": ("D", "diamond*"), "cross": ("x", "x"), "plus": ("+", "+"), "none": (None, None)}
LINES = {"solid": ("-", "solid"), "dashed": ("--", "dashed"), "dotted": (":", "dotted"),
         "dashdot": ("-.", "dashdotted"), "none": ("none", None)}
MAX_PIXELS = 60_000_000
MAX_TEX_POINTS = 20_000


def texts(scene):
    for panel in scene.panels:
        yield panel.spec.get("title", "")
        yield panel.axis_label("x")
        yield panel.axis_label("y")
        yield from panel.ticks or []
        yield from (a["text"] for a in panel.spec.get("annotations", []))
        yield from (p["label"] for p in panel.primitives if p.get("label"))
        if panel.colorbar:
            yield panel.colorbar["label"]


def _find(family):
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            path = matplotlib.font_manager.findfont(family, fallback_to_default=False)
    except ValueError:
        return None
    return str(path)


def resolve_fonts(spec, scene):
    """Font families to use, so that every character has a glyph; otherwise a clear error."""
    manager = matplotlib.font_manager.fontManager
    if "file" in spec:
        path = spec["file"]
        if not os.path.isabs(path) or not path.lower().endswith(".ttf") or not os.path.isfile(path):
            raise WorkerError("plot.font", "font.file must be the absolute path of a TrueType (.ttf) file.")
        try:
            manager.addfont(path)
            family = FT2Font(path).family_name
        except (OSError, RuntimeError):
            raise WorkerError("plot.font", "The font file cannot be read.") from None
        manager.ttflist.insert(0, manager.ttflist.pop())
        manager._findfont_cached.cache_clear()
        chosen = [(family, path)]
    elif "family" in spec:
        path = _find(spec["family"])
        if path is None:
            raise WorkerError("plot.font", f"The font '{spec['family']}' is not installed.")
        chosen = [(spec["family"], path)]
    else:
        chosen = []
    chosen.append((DEFAULT_FONT, _find(DEFAULT_FONT)))
    needed = {c for text in texts(scene) for c in text if c >= " "}

    def missing():
        covered = set()
        for _, path in chosen:
            covered |= set(FT2Font(path).get_charmap())
        return {c for c in needed if ord(c) not in covered}

    tried = []
    for family in FALLBACKS:
        absent = missing()
        if not absent:
            break
        path = _find(family)
        tried.append(family)
        if path and path.lower().endswith(".ttf") and any(ord(c) in FT2Font(path).get_charmap() for c in absent):
            chosen.append((family, path))
    if absent := missing():
        raise WorkerError("plot.missing_glyphs",
                          "No available font can draw some characters; give font.file with a TrueType font that "
                          "has them.", {"characters": "".join(sorted(absent))[:100], "tried": tried})
    used = []
    for family, path in chosen:
        with open(path, "rb") as handle:
            used.append({"family": family, "file": os.path.basename(path),
                         "sha256": "sha256:" + hashlib.sha256(handle.read()).hexdigest()})
    return [family for family, _ in chosen], used


def _draw(figure, axes, panel, size):
    bottom = None
    if panel.log["y"]:
        heights = [h for p in panel.primitives if p["kind"] == "bars" for h in p["height"] if h > 0]
        bottom = panel.spec.get("y", {}).get("min", min(heights) / 10 if heights else None)
    for item in panel.primitives:
        kind = item["kind"]
        style = item.get("style", {})
        label = for_matplotlib(item["label"]) if item.get("label") else None
        color, alpha = style.get("color"), style.get("alpha")
        width = style.get("lineWidth", 1.2)
        if kind in ("line", "errorbar"):
            look = {"color": color, "alpha": alpha, "linewidth": width, "label": label,
                    "linestyle": LINES[style.get("lineStyle", "solid")][0],
                    "marker": MARKERS[style.get("marker", "none")][0], "markersize": style.get("markerSize", 4)}
            if kind == "line":
                axes.plot(item["x"], item["y"], **look)
            else:
                axes.errorbar(item["x"], item["y"], xerr=item["xerr"], yerr=item["yerr"], capsize=2,
                              elinewidth=0.8, **look)
        elif kind == "band":
            axes.fill_between(item["x"], item["low"], item["high"], color=color, alpha=0.2, linewidth=0)
        elif kind == "bars":
            base = bottom or 0
            axes.bar(item["left"], [h - base for h in item["height"]],
                     width=[r - lo for lo, r in zip(item["left"], item["right"], strict=True)], bottom=base,
                     align="edge", color=color, alpha=alpha, label=label, yerr=item["yerr"], capsize=2,
                     edgecolor="white", linewidth=0.3)
        elif kind == "boxes":
            entries = [{"med": m, "q1": q1, "q3": q3, "whislo": lo, "whishi": hi, "fliers": out}
                       for _, q1, m, q3, lo, hi, out in item["boxes"]]
            line = {"color": color, "linewidth": width}
            axes.bxp(entries, positions=[b[0] for b in item["boxes"]], widths=0.6, manage_ticks=False,
                     boxprops=line, whiskerprops=line, capprops=line, medianprops={**line, "linewidth": width * 1.6},
                     flierprops={"marker": "o", "markersize": 3, "markeredgecolor": color})
        elif kind == "mesh":
            bar = panel.colorbar
            mesh = axes.pcolormesh(item["xedges"], item["yedges"], item["z"], cmap=bar["map"], vmin=bar["low"],
                                   vmax=bar["high"], shading="flat")
            figure.colorbar(mesh, ax=axes, label=for_matplotlib(bar["label"]))
        elif kind == "density":
            bar = panel.colorbar
            if item["log"]:
                norm = matplotlib.colors.LogNorm(1, max(bar["high"], 10))
            else:
                norm = matplotlib.colors.Normalize(0, bar["high"])
            # Edges in the face colour keep a bin with a single point visible.
            mesh = axes.pcolormesh(item["xedges"], item["yedges"], item["z"], cmap=bar["map"], norm=norm,
                                   shading="flat", edgecolors="face", linewidth=0.3)
            figure.colorbar(mesh, ax=axes).set_label(
                for_matplotlib(bar["label"]), size=matplotlib.rcParams["font.size"] * DENSITY_LABEL_SCALE)
        elif kind == "contour":
            bar = panel.colorbar
            norm = matplotlib.colors.Normalize(bar["low"], bar["high"])
            table = matplotlib.colormaps[bar["map"]]
            for level, x, y in item["lines"]:
                axes.plot(x, y, color=table(norm(level)), linewidth=width)
            figure.colorbar(matplotlib.cm.ScalarMappable(norm, table), ax=axes, label=for_matplotlib(bar["label"]))
        elif kind == "zero":
            axes.axhline(0, color="#777777", linewidth=0.8)
    for axis, setter, limit, label in (("x", axes.set_xscale, axes.set_xlim, axes.set_xlabel),
                                       ("y", axes.set_yscale, axes.set_ylim, axes.set_ylabel)):
        spec = panel.spec.get(axis, {})
        if panel.log[axis]:
            setter("log")
        if "min" in spec or "max" in spec:
            limit(spec.get("min"), spec.get("max"))
        label(for_matplotlib(panel.axis_label(axis)))
    if panel.ticks is not None:
        axes.set_xticks(range(len(panel.ticks)), [for_matplotlib(t) for t in panel.ticks])
    if "title" in panel.spec:
        axes.set_title(for_matplotlib(panel.spec["title"]))
    if panel.spec.get("grid"):
        axes.grid(True, linewidth=0.4, alpha=0.5)
    for note in panel.spec.get("annotations", []):
        axes.annotate(for_matplotlib(note["text"]), (note["x"], note["y"]))
    legend = panel.spec.get("legend", "best")
    if legend != "none" and axes.get_legend_handles_labels()[0]:
        axes.legend(loc=legend, frameon=False)


def matplotlib_files(scene, formats, ctx):
    """{format: bytes} for pdf, svg and png, plus the fonts used."""
    config = scene.config
    size = config.get("size", {"width": 120, "height": 90})
    dpi = config.get("dpi", 300)
    inches = (size["width"] / 25.4, size["height"] / 25.4)
    if "png" in formats and inches[0] * dpi * inches[1] * dpi > MAX_PIXELS:
        raise WorkerError("limit.plot", "The raster image would be too large; lower dpi or size.",
                          {"maxPixels": MAX_PIXELS})
    font_spec = config.get("font", {})
    out = {}
    with matplotlib.rc_context():
        # A user's matplotlibrc must not change the output.
        matplotlib.rcParams.update({k: v for k, v in matplotlib.rcParamsDefault.items() if k != "backend"})
        families, used = resolve_fonts(font_spec, scene)
        base = font_spec.get("size", 9)
        matplotlib.rcParams.update({
            "font.family": families, "font.size": base, "axes.titlesize": base, "legend.fontsize": base * 0.9,
            "xtick.labelsize": base * 0.9, "ytick.labelsize": base * 0.9, "pdf.fonttype": 42,
            "svg.fonttype": "path", "svg.hashsalt": "litcius", "text.usetex": False, "mathtext.fontset": "dejavusans",
            "axes.unicode_minus": True,
        })
        figure = Figure(figsize=inches, dpi=dpi, layout="constrained")
        layout = config.get("layout", {})
        grid = figure.add_gridspec(layout.get("rows", 1), layout.get("columns", 1))
        for panel in scene.panels:
            ctx.progress("draw")
            spec = panel.spec
            row, column = spec.get("row", 0), spec.get("column", 0)
            axes = figure.add_subplot(grid[row:row + spec.get("rowSpan", 1), column:column + spec.get("columnSpan", 1)])
            _draw(figure, axes, panel, size)
        metadata = {"pdf": {"CreationDate": None, "Creator": "litcius_worker", "Producer": None},
                    "svg": {"Date": None, "Creator": "litcius_worker"}, "png": {"Software": None}}
        for name in formats:
            ctx.progress(f"write {name}")
            buffer = io.BytesIO()
            figure.savefig(buffer, format=name, dpi=dpi, metadata=metadata[name])
            out[name] = buffer.getvalue()
    return out, used


def _rgb(color):
    r, g, b = (int(round(v * 255)) for v in matplotlib.colors.to_rgb(color))
    return f"{{rgb,255:red,{r};green,{g};blue,{b}}}"


def _num(value):
    return format(value, ".12g")


def _coordinates(x, y, extra=None):
    out = []
    for k, (a, b) in enumerate(zip(x, y, strict=True)):
        point = f"({_num(a)},{_num(b)})"
        if extra:
            point += f" +- ({_num(extra[0][k])},{_num(extra[1][k])})"
        out.append(point)
    return "\n".join(out)


def _polygon(points, options):
    return f"\\addplot[{options}] coordinates {{{' '.join(f'({_num(a)},{_num(b)})' for a, b in points)}}} -- cycle;"


def pgfplots(scene, ctx):
    """A tikzpicture for \\usepackage{pgfplots}; returns (bytes, warnings)."""
    if scene.density:
        raise WorkerError("plot.density_pgfplots", "Density plots cannot be written as PGFPlots; export PDF instead.")
    total = 0
    for panel in scene.panels:
        for item in panel.primitives:
            total += len(item.get("x", ())) + 4 * len(item.get("left", ())) + 4 * sum(map(len, item.get("z", ())))
            total += sum(len(line[1]) for line in item.get("lines", ()))
    if total > MAX_TEX_POINTS:
        raise WorkerError("limit.plot", "Too many points for TeX; export PDF instead.",
                          {"maxPoints": MAX_TEX_POINTS, "points": total})
    config = scene.config
    size = config.get("size", {"width": 120, "height": 90})
    layout = config.get("layout", {})
    rows, columns = layout.get("rows", 1), layout.get("columns", 1)
    width, height = size["width"] / columns, size["height"] / rows
    out = ["% Generated by litcius_worker. Needs \\usepackage{pgfplots} and \\pgfplotsset{compat=1.18}.",
           "\\begin{tikzpicture}"]
    for panel in scene.panels:
        ctx.progress("pgfplots")
        spec = panel.spec
        span_r, span_c = spec.get("rowSpan", 1), spec.get("columnSpan", 1)
        x0 = spec.get("column", 0) * width
        y0 = (rows - spec.get("row", 0) - span_r) * height
        # A colour bar and its labels take about a quarter of the panel.
        share = 0.74 if panel.colorbar else 1.0
        options = [f"at={{({_num(x0)}mm,{_num(y0)}mm)}}", f"width={_num(width * span_c * share)}mm",
                   f"height={_num(height * span_r)}mm", f"xlabel={{{for_tex(panel.axis_label('x'))}}}",
                   f"ylabel={{{for_tex(panel.axis_label('y'))}}}"]
        if "title" in spec:
            options.append(f"title={{{for_tex(spec['title'])}}}")
        for axis in "xy":
            limits = spec.get(axis, {})
            if panel.log[axis]:
                options.append(f"{axis}mode=log")
            for end in ("min", "max"):
                if end in limits:
                    options.append(f"{axis}{end}={_num(limits[end])}")
        if spec.get("grid"):
            options.append("grid=major")
        if panel.ticks is not None:
            options.append(f"xtick={{{','.join(str(k) for k in range(len(panel.ticks)))}}}")
            options.append(f"xticklabels={{{','.join('{' + for_tex(t) + '}' for t in panel.ticks)}}}")
        legend = spec.get("legend", "best")
        if legend in ("upper left", "upper right", "lower left", "lower right"):
            side = {"upper left": "north west", "upper right": "north east", "lower left": "south west",
                    "lower right": "south east"}[legend]
            options.append(f"legend pos={side}")
        options.append("legend style={draw=none,fill=none}")
        if panel.colorbar:
            bar = panel.colorbar
            table = matplotlib.colormaps[bar["map"]]
            samples = " ".join("rgb255=({},{},{})".format(*(round(v * 255) for v in table(k / 16)[:3]))
                               for k in range(17))
            if any(p["kind"] == "mesh" for p in panel.primitives):
                options.append("enlargelimits=false")
            high = bar["high"] if bar["high"] > bar["low"] else bar["low"] + 1
            options += ["colorbar", f"colormap={{litcius}}{{{samples}}}", f"point meta min={_num(bar['low'])}",
                        f"point meta max={_num(high)}",
                        f"colorbar style={{ylabel={{{for_tex(bar['label'])}}}}}"]
        out.append("\\begin{axis}[\n  " + ",\n  ".join(options) + "]")
        heights = [h for p in panel.primitives if p["kind"] == "bars" for h in p["height"] if h > 0]
        floor = spec.get("y", {}).get("min", min(heights) / 10 if heights else 1) if panel.log["y"] else 0
        for item in panel.primitives:
            out.extend(_tex_item(item, panel, floor))
            if item.get("label") and legend != "none":
                out.append(f"\\addlegendentry{{{for_tex(item['label'])}}}")
        for note in spec.get("annotations", []):
            out.append(f"\\node[anchor=south west] at (axis cs:{_num(note['x'])},{_num(note['y'])}) "
                       f"{{{for_tex(note['text'])}}};")
        out.append("\\end{axis}")
    out.append("\\end{tikzpicture}")
    content = "\n".join(out) + "\n"
    notes = []
    if any(ord(c) > 0x24F for c in content):
        notes.append(text_warning("plot.pgfplots_unicode"))
    return content.encode(), notes


def _tex_item(item, panel, floor):
    kind, style = item["kind"], item.get("style", {})
    color = _rgb(style.get("color", "#000000"))
    width = f"line width={_num(style.get('lineWidth', 1.2) * 0.6)}pt"
    forget = [] if item.get("label") else ["forget plot"]
    if kind in ("line", "errorbar"):
        mark = MARKERS[style.get("marker", "none")][1]
        dash = LINES[style.get("lineStyle", "solid")][1]
        options = [f"color={color}", width, dash or "only marks", f"mark={mark}" if mark else "no marks",
                   f"mark size={_num(style.get('markerSize', 4) / 2.4)}pt", "mark options={solid}", *forget]
        if kind == "line":
            yield f"\\addplot[{', '.join(options)}] coordinates {{\n{_coordinates(item['x'], item['y'])}\n}};"
            return
        bars = ["error bars/.cd"]
        zeros = [0.0] * len(item["x"])
        for axis, values in (("x", item["xerr"]), ("y", item["yerr"])):
            if values:
                bars += [f"{axis} dir=both", f"{axis} explicit"]
        extra = (item["xerr"] or zeros, item["yerr"] or zeros)
        yield (f"\\addplot+[{', '.join(options)}, {', '.join(bars)}] coordinates {{\n"
               f"{_coordinates(item['x'], item['y'], extra)}\n}};")
    elif kind == "band":
        points = list(zip(item["x"], item["high"], strict=True)) + \
            list(zip(item["x"], item["low"], strict=True))[::-1]
        yield _polygon(points, f"draw=none, fill={color}, fill opacity=0.2, forget plot")
    elif kind == "bars":
        for k, (left, right, top) in enumerate(zip(item["left"], item["right"], item["height"], strict=True)):
            legend = ["area legend"] if k == 0 and item.get("label") else ["forget plot"]
            top = max(top, floor) if panel.log["y"] else top
            yield _polygon([(left, floor), (left, top), (right, top), (right, floor)],
                           ", ".join([f"draw=white, fill={color}, no marks", *legend]))
            # The legend entry belongs to the first rectangle.
            if k == 0 and item.get("label"):
                yield f"\\addlegendentry{{{for_tex(item['label'])}}}"
                item = {**item, "label": None}
        for k, error in enumerate(item["yerr"] or []):
            center = (item["left"][k] + item["right"][k]) / 2
            yield (f"\\addplot[black, no marks, forget plot] coordinates "
                   f"{{({_num(center)},{_num(item['height'][k] - error)}) "
                   f"({_num(center)},{_num(item['height'][k] + error)})}};")
    elif kind == "boxes":
        for position, q1, median, q3, low, high, outliers in item["boxes"]:
            plain = f"color={color}, {width}, no marks, forget plot"
            yield _polygon([(position - 0.3, q1), (position - 0.3, q3), (position + 0.3, q3), (position + 0.3, q1)],
                           plain)
            for a, b in (((position - 0.3, median), (position + 0.3, median)), ((position, q3), (position, high)),
                         ((position, q1), (position, low)), ((position - 0.15, high), (position + 0.15, high)),
                         ((position - 0.15, low), (position + 0.15, low))):
                yield (f"\\addplot[{plain}] coordinates {{({_num(a[0])},{_num(a[1])}) "
                       f"({_num(b[0])},{_num(b[1])})}};")
            if outliers:
                yield (f"\\addplot[color={color}, only marks, mark=o, forget plot] coordinates "
                       f"{{{_coordinates([position] * len(outliers), outliers)}}};")
    elif kind == "mesh":
        bar = panel.colorbar
        table = matplotlib.colormaps[bar["map"]]
        span = (bar["high"] - bar["low"]) or 1
        for j, row in enumerate(item["z"]):
            for i, value in enumerate(row):
                if math.isnan(value):
                    continue
                fill = _rgb(table((value - bar["low"]) / span))
                x, y = item["xedges"], item["yedges"]
                yield _polygon([(x[i], y[j]), (x[i + 1], y[j]), (x[i + 1], y[j + 1]), (x[i], y[j + 1])],
                               f"draw={fill}, fill={fill}, no marks, forget plot")
    elif kind == "contour":
        bar = panel.colorbar
        table = matplotlib.colormaps[bar["map"]]
        span = (bar["high"] - bar["low"]) or 1
        for level, x, y in item["lines"]:
            yield (f"\\addplot[color={_rgb(table((level - bar['low']) / span))}, {width}, no marks, forget plot] "
                   f"coordinates {{\n{_coordinates(x, y)}\n}};")
    elif kind == "zero":
        low, high = item["span"]
        yield f"\\addplot[gray, no marks, forget plot] coordinates {{({_num(low)},0) ({_num(high)},0)}};"
