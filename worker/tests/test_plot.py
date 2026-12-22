import csv
import json
import os
import shutil
import subprocess
from pathlib import Path

import jsonschema
import pytest
from conftest import FIXTURE, WORKER

from litcius_worker import plot

DATA = "x,y,z,g,s\n" + "".join(f"{i},{2 * i + 1 + (i % 3) / 10},{(i - 4) ** 2},{'ab'[i % 2]},0.2\n"
                               for i in range(1, 11))
GRID = "a,b,v\n" + "".join(f"{i},{j},{i * j + i}\n" for i in range(5) for j in range(4))


def config(*series, **panel):
    return {"schemaVersion": "1.0", "size": {"width": 100, "height": 70}, "dpi": 100,
            "panels": [{**panel, "series": [{"data": "d", **s} for s in series]}]}


def render(worker, dataset, spec, formats=("pdf", "svg", "png", "pgfplots", "csv"), tag="f"):
    outputs = [{"format": f, "path": str(worker.tmp / f"{tag}.{'tex' if f == 'pgfplots' else f}")} for f in formats]
    return worker("plot.render", config=spec, datasets={"d": dataset}, outputs=outputs)


ALL = {
    "line": {"type": "line", "x": "x", "y": "y", "label": "run 1"},
    "scatter": {"type": "scatter", "x": "x", "y": "z"},
    "errorbar": {"type": "errorbar", "x": "x", "y": "y", "yError": "s"},
    "bar": {"type": "bar", "x": "x", "y": "y", "label": "bars"},
    "categorical": {"type": "bar", "x": "g", "y": "y"},
    "histogram": {"type": "histogram", "column": "y", "bins": 5},
    "box": {"type": "box", "column": "z", "group": "g"},
    "fit": {"type": "fit", "x": "x", "y": "y", "model": "linear", "band": "confidence", "label": "fit"},
    "poly": {"type": "fit", "x": "x", "y": "z", "model": "polynomial", "degree": 2, "band": "prediction"},
    "power": {"type": "fit", "x": "x", "y": "y", "model": "power", "band": "confidence"},
    "residuals": {"type": "residuals", "x": "x", "y": "y", "model": "linear"},
    "heatmap": {"type": "heatmap", "x": "a", "y": "b", "z": "v"},
    "contour": {"type": "contour", "x": "a", "y": "b", "z": "v", "colormap": "cividis"},
}


def test_schema_file_matches_the_code():
    committed = json.loads((WORKER / "litcius_worker" / "plot.schema.json").read_text(encoding="utf-8"))
    assert committed == plot.schema()
    jsonschema.Draft202012Validator.check_schema(committed)
    jsonschema.validate(config(*[s for k, s in ALL.items() if k in ("line", "fit")]) | {}, committed)


def dataset_for(worker, name):
    if name == "categorical":
        return worker.open("g,y\nalpha,1\nbeta,3\ngamma,2\n", header=True)
    return worker.open(GRID) if name in ("heatmap", "contour") else worker.open(DATA)


@pytest.mark.parametrize("name", sorted(ALL))
def test_every_plot_type_exports_every_format(worker, name):
    out = render(worker, dataset_for(worker, name), config(ALL[name]))
    paths = {f["format"]: Path(f["path"]).read_bytes() for f in out["files"]}
    assert paths["pdf"].startswith(b"%PDF") and paths["png"].startswith(b"\x89PNG") and b"<svg" in paths["svg"]
    assert paths["pgfplots"].count(b"\\begin{axis}") == 1 and len(paths["csv"].splitlines()) > 2
    assert out["series"][0]["plotted"] > 0


def test_output_is_deterministic_and_fonts_are_embedded(worker):
    dataset = worker.open(DATA)
    spec = config(ALL["fit"], ALL["errorbar"], grid=True, title="T")
    first = render(worker, dataset, spec, tag="a")
    second = render(worker, dataset, spec, tag="b")
    assert [f["sha256"] for f in first["files"]] == [f["sha256"] for f in second["files"]]
    pdf = Path(first["files"][0]["path"]).read_bytes()
    assert b"/FontFile2" in pdf and b"CreationDate" not in pdf
    assert b"<dc:date>" not in Path(first["files"][1]["path"]).read_bytes()
    assert first["fonts"][0]["family"] == "DejaVu Sans" and first["record"]["libraries"]["matplotlib"]


def test_subplots_and_units_in_labels(worker):
    dataset = worker.open(DATA)
    worker("dataset.setMetadata", datasetId=dataset, metadata={"columns": {"x": {"unit": "deg"}, "y": {"unit": "m/s"},
                                                                            "z": {"unit": "Pa"}}})
    spec = config(ALL["line"])
    spec["layout"] = {"rows": 2, "columns": 1}
    spec["panels"].append({"row": 1, "series": [{"data": "d", **ALL["scatter"]}],
                           "y": {"label": "$\\Delta p$", "scale": "log"}})
    spec["nonPositiveOnLog"] = "exclude"
    out = render(worker, dataset, spec)
    tex = Path(out["files"][3]["path"]).read_text(encoding="utf-8")
    assert "xlabel={x (deg)}" in tex and "ylabel={y (m/s)}" in tex and r"\ensuremath{\Delta p} (Pa)" in tex
    assert out["series"][1]["dropped"]["nonPositiveOnLog"] == {"count": 1, "ranges": [[4, 4]]}
    mixed = config(ALL["line"], ALL["scatter"])
    assert worker.error("plot.render", config=mixed, datasets={"d": dataset},
                        outputs=[{"format": "pdf", "path": str(worker.tmp / "m.pdf")}]).code == "plot.unit_mismatch"


def test_nothing_is_dropped_silently(worker):
    dataset = worker.open("x,y\n1,1\n2,\n3,inf\n-4,2\n50,3\n")
    spec = config({"type": "line", "x": "x", "y": "y"}, x={"scale": "log", "max": 10})
    error = worker.error("plot.render", config=spec, datasets={"d": dataset},
                         outputs=[{"format": "pdf", "path": str(worker.tmp / "n.pdf")}])
    assert error.code == "plot.non_positive_on_log" and error.details["rows"] == [[4, 4]]
    assert not (worker.tmp / "n.pdf").exists()
    spec["nonPositiveOnLog"] = "exclude"
    out = render(worker, dataset, spec)
    series = out["series"][0]
    assert series["plotted"] == 2 and set(series["dropped"]) == {"missing", "nonFinite", "nonPositiveOnLog"}
    assert series["outOfRange"] == {"count": 1, "ranges": [[5, 5]]}
    assert any(w["code"] == "plot.out_of_range" for w in out["warnings"])


def test_plotted_data_csv(worker):
    out = render(worker, worker.open(DATA), config(ALL["fit"]), formats=("csv",))
    with open(out["files"][0]["path"], encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle))
    assert sum(r["element"] == "point" for r in rows) == 10
    curve = [r for r in rows if r["element"] == "curve"]
    assert len(curve) == 200 and float(curve[0]["lower"]) < float(curve[0]["y"]) < float(curve[0]["upper"])


HANGUL = {"type": "line", "x": "x", "y": "y", "label": "양력 계수"}


def hangul_font():
    from litcius_worker.render import FALLBACKS, _find

    return any((path := _find(f)) and path.lower().endswith(".ttf") for f in FALLBACKS)


def test_hangul_labels_work_or_fail_clearly(worker):
    dataset = worker.open(DATA)
    spec = config(HANGUL, title="받음각")
    # CI sets this so that a missing or unusable font cannot pass as the error branch.
    if hangul_font() or os.environ.get("LITCIUS_REQUIRE_HANGUL"):
        out = render(worker, dataset, spec)
        assert len(out["fonts"]) >= 2 and any(w["code"] == "plot.pgfplots_unicode" for w in out["warnings"])
    else:
        error = worker.error("plot.render", config=spec, datasets={"d": dataset},
                             outputs=[{"format": "pdf", "path": str(worker.tmp / "h.pdf")}])
        assert error.code == "plot.missing_glyphs" and "각" in error.details["characters"]


def test_a_character_no_font_has_is_an_error(worker):
    error = worker.error("plot.render", config=config(ALL["line"], title="\U000e0001\U0010fffd"),
                         datasets={"d": worker.open(DATA)},
                         outputs=[{"format": "pdf", "path": str(worker.tmp / "z.pdf")}])
    assert error.code == "plot.missing_glyphs"


@pytest.mark.parametrize("change,code", [
    ({"size": {"width": 5, "height": 5}}, "plot.invalid"), ({"extra": 1}, "plot.invalid"),
    ({"layout": {"rows": 1}, "panels": [{"row": 1, "series": [{"type": "line", "data": "d", "x": "x", "y": "y"}]}]},
     "plot.invalid"),
    ({"panels": [{"series": [{"type": "line", "data": "nope", "x": "x", "y": "y"}]}]}, "plot.invalid"),
    ({"panels": [{"series": [{"type": "pie", "data": "d"}]}]}, "plot.invalid"),
    ({"panels": [{"title": "$\\input{/etc/passwd}$", "series": [{"type": "line", "data": "d", "x": "x", "y": "y"}]}]},
     "plot.math"),
    ({"font": {"file": "/etc/passwd"}}, "plot.font"),
    ({"font": {"family": "No Such Font"}}, "plot.font"),
])
def test_invalid_plots(worker, change, code):
    spec = {**config(ALL["line"]), **change}
    error = worker.error("plot.render", config=spec, datasets={"d": worker.open(DATA)},
                         outputs=[{"format": "pgfplots", "path": str(worker.tmp / "i.tex")},
                                  {"format": "pdf", "path": str(worker.tmp / "i.pdf")}])
    assert error.code == code and not list(worker.tmp.glob("i.*"))


def test_tex_text_is_escaped(worker):
    out = render(worker, worker.open(DATA), config(ALL["line"], title=r"\input{x} 50% & $5"), formats=("pgfplots",))
    tex = Path(out["files"][0]["path"]).read_text(encoding="utf-8")
    assert r"\textbackslash{}input\{x\} 50\% \& \$5" in tex


@pytest.mark.skipif(not shutil.which("pdflatex") and not os.environ.get("LITCIUS_REQUIRE_TEX"),
                    reason="no TeX installation")
def test_pgfplots_compiles(worker):
    body = []
    for k, name in enumerate(sorted(ALL)):
        out = render(worker, dataset_for(worker, name), config(ALL[name], title=name, legend="upper left"),
                     formats=("pgfplots",), tag=f"p{k}")
        body.append(f"\\input{{p{k}.tex}}\\par")
    (worker.tmp / "main.tex").write_text(
        "\\documentclass{article}\\usepackage{pgfplots}\\pgfplotsset{compat=1.18}\\begin{document}\n"
        + "\n".join(body) + "\n\\end{document}\n", encoding="utf-8")
    done = subprocess.run(["pdflatex", "-interaction=nonstopmode", "-halt-on-error", "-no-shell-escape", "main.tex"],
                          cwd=worker.tmp, capture_output=True, text=True, errors="replace", timeout=90)
    assert done.returncode == 0, done.stdout[-2000:]
    assert (worker.tmp / "main.pdf").exists() and out


def test_synthetic_aerodynamics_figure(worker):
    """The SYNTHETIC fixture data."""
    dataset = worker("dataset.open", path=str(FIXTURE / "data" / "raw" / "wind_tunnel.csv"))["datasetId"]
    spec = config({"type": "fit", "x": "alpha_deg", "y": "cl", "model": "linear", "band": "confidence",
                   "label": "synthetic"}, title="SYNTHETIC lift curve")
    out = render(worker, dataset, spec)
    assert out["fits"][0]["coefficients"][1]["estimate"] > 0.09
