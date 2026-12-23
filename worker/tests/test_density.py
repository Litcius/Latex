"""Density series: every row is binned or reported, and the counts are the same everywhere."""

import csv
import hashlib

import numpy

# Bin counts of fixed rows. A change here changes recorded figures.
GOLDEN = "487fb732d2463d81f22753988a66ec1e2acaa24b2f1c786f44d86a9ca04389ca"


def test_counts_equal_the_rows_drawn(worker):
    random = numpy.random.default_rng(7)
    x, y = random.normal(size=3000).round(3), random.normal(size=3000).round(3)
    rows = [f"{a},{b}" for a, b in zip(x.tolist(), y.tolist(), strict=True)] + [",1", "1,", "inf,0", "9,9"]
    dataset = worker.open("x,y\n" + "\n".join(rows) + "\n")
    config = {"schemaVersion": "1.0", "panels": [{"x": {"min": -2, "max": 2}, "series": [
        {"data": "d", "type": "density", "x": "x", "y": "y", "bins": 20, "binsY": 10}]}]}
    outputs = [{"format": f, "path": str(worker.tmp / f"d.{f}")} for f in ("csv", "pdf")]
    out = worker("plot.render", config=config, datasets={"d": dataset}, outputs=outputs)
    [series] = out["series"]
    with open(outputs[0]["path"], newline="") as handle:
        bins = list(csv.DictReader(handle))
    dropped = series["dropped"]["missing"]["count"] + series["dropped"]["nonFinite"]["count"]
    assert sum(int(b["count"]) for b in bins) == series["plotted"]
    assert series["plotted"] + series["outOfRange"]["count"] + dropped == len(rows)
    # The reported edges explain every count.
    for b in bins[:25]:
        low_x, high_x, low_y, high_y = (float(b[k]) for k in ("xLow", "xHigh", "yLow", "yHigh"))
        inside = ((x >= low_x) & (x <= high_x if high_x == 2 else x < high_x)
                  & (y >= low_y) & (y <= high_y if high_y == series["density"]["y"][1] else y < high_y))
        assert int(b["count"]) == int(inside.sum())
    assert series["density"]["bins"] == [20, 10] and out["record"]["density"][0]["n"] == series["plotted"]


def test_golden_counts(worker):
    dataset = worker.open("x,y\n" + "".join(f"{(i * 37) % 101},{(i * i) % 53}.5\n" for i in range(500)))
    config = {"schemaVersion": "1.0", "panels": [{"series": [
        {"data": "d", "type": "density", "x": "x", "y": "y", "bins": 10}]}]}
    path = worker.tmp / "g.csv"
    worker("plot.render", config=config, datasets={"d": dataset}, outputs=[{"format": "csv", "path": str(path)}])
    assert hashlib.sha256(path.read_bytes()).hexdigest() == GOLDEN


def test_too_many_points_suggests_density_and_is_not_switched(worker, monkeypatch):
    from litcius_worker import plot

    monkeypatch.setattr(plot, "MAX_POINTS", 3)
    dataset = worker.open("x,y\n1,2\n2,3\n3,4\n4,5\n")
    config = {"schemaVersion": "1.0", "panels": [{"series": [{"data": "d", "type": "scatter", "x": "x", "y": "y"}]}]}
    error = worker.error("plot.render", config=config, datasets={"d": dataset},
                         outputs=[{"format": "csv", "path": str(worker.tmp / "s.csv")}])
    assert error.code == "limit.plot"
    assert (error.details["suggest"], error.details["panel"], error.details["series"]) == ("density", 0, 0)
