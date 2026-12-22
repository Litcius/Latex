import json

import jsonschema
import pytest
from conftest import WORKER

from litcius_worker import pipeline

DATA = """run,alpha,cl,temp
1,-2,-0.02,20
2,0,0.19,21
3,2,0.40,
4,2,0.40,
5,4,0.60,22
6,30,0.90,22
"""


def test_schema_file_matches_the_code():
    committed = json.loads((WORKER / "litcius_worker" / "pipeline.schema.json").read_text(encoding="utf-8"))
    assert committed == pipeline.schema()
    jsonschema.Draft202012Validator.check_schema(committed)


STEPS = [
    {"op": "filter", "where": "alpha <= 6", "id": "scope"},
    {"op": "derive", "name": "alpha_rad", "expression": "radians(alpha)", "unit": "rad"},
    {"op": "derive", "name": "ratio", "expression": "exp(cl) / sqrt(alpha + 3) + alpha ** 0.5"},
    {"op": "duplicates", "action": "flag", "columns": ["alpha", "cl"]},
    {"op": "missing", "strategy": "interpolate", "columns": ["temp"], "x": "run"},
    {"op": "sort", "by": [{"column": "cl", "descending": True}]},
    {"op": "rename", "columns": [{"from": "cl", "to": "lift"}]},
]


def test_pipeline_is_deterministic_and_reports_rows(worker):
    dataset = worker.open(DATA)
    out = worker.run(dataset, *STEPS)
    again = worker.run(worker.open(DATA), *STEPS)
    assert out["outputHash"] == again["outputHash"]
    steps = out["steps"]
    assert (steps[0]["rowsIn"], steps[0]["rowsOut"]) == (6, 5)
    assert steps[0]["removed"]["condition_false"] == {"count": 1, "ranges": [[6, 6]], "truncated": False}
    assert steps[2]["flagged"]["error: domain error"]["ranges"] == [[1, 1]]
    assert steps[3]["flagged"]["duplicate"]["ranges"] == [[4, 4]]
    assert steps[4]["filled"]["temp"]["ranges"] == [[3, 4]]
    path = worker.tmp / "out.csv"
    written = worker("dataset.write", datasetId=out["datasetId"], path=str(path))
    assert written["sha256"] == out["outputHash"]
    content = path.read_bytes()
    assert b"\r" not in content and content.endswith(b"\n")
    assert content.splitlines()[0] == b"run,alpha,lift,temp,alpha_rad,ratio,duplicate"


def test_golden_output_hash(worker):
    """Pins the canonical format; a change here changes every recorded pipeline result."""
    out = worker.run(worker.open(DATA), *STEPS)
    assert out["outputHash"] == GOLDEN
    assert out["platformSensitive"] is False


GOLDEN = "sha256:c2c0e8a05baea37be78e157c2e86274983272829cbfb21cbcba834fafd6153ef"


def test_steps_can_be_disabled_and_reordered(worker):
    dataset = worker.open(DATA)
    keep = {"op": "filter", "where": "temp > 20", "onMissing": "keep"}
    drop = {"op": "missing", "strategy": "drop_rows"}
    assert worker.run(dataset, keep, drop)["rows"] == 3
    out = worker.run(dataset, {**keep, "enabled": False}, drop)
    assert out["rows"] == 4 and out["steps"][0] == {
        "index": 0, "op": "filter", "enabled": False, "rowsIn": 6, "rowsOut": 6,
        "warnings": [], "removed": {}, "flagged": {}, "filled": {}}
    assert worker("dataset.info", datasetId=dataset)["rows"] == 6


def test_undefined_predicate_is_not_silent(worker):
    dataset = worker.open(DATA)
    step = {"op": "filter", "where": "temp > 20"}
    error = worker.error("pipeline.run", datasetId=dataset, pipeline={"schemaVersion": "1.0", "steps": [step]})
    assert error.code == "pipeline.missing_predicate" and error.details["rows"] == [[3, 4]]
    out = worker.run(dataset, {**step, "onMissing": "remove"})
    assert out["steps"][0]["removed"]["condition_missing"]["count"] == 2
    listed = worker("dataset.reportRows", datasetId=out["datasetId"], step=0, category="removed",
                    reason="condition_missing")
    assert listed["ranges"] == [[3, 4]]


@pytest.mark.parametrize("strategy,expected", [("fill_mean", "21.25"), ("fill_median", "21.5"),
                                               ("forward_fill", "21"), ("fill_value", "0")])
def test_missing_strategies(worker, strategy, expected):
    step = {"op": "missing", "strategy": strategy, "columns": ["temp"]}
    if strategy == "fill_value":
        step["value"] = 0
    out = worker.run(worker.open(DATA), step)
    assert worker.cells(out["datasetId"], "temp")[2] == expected


def test_outliers_are_flagged_not_removed(worker):
    for method in ("iqr", "mad", "zscore"):
        out = worker.run(worker.open(DATA), {"op": "outliers", "column": "alpha", "method": method,
                                             **({"threshold": 2} if method == "zscore" else {})})
        assert out["rows"] == 6
        assert out["steps"][0]["flagged"]["outlier"]["ranges"] == [[6, 6]]


def test_units_normalise_aggregate_merge_resample(worker):
    dataset = worker.open(DATA)
    worker("dataset.setMetadata", datasetId=dataset, metadata={
        "columns": {"alpha": {"unit": "deg", "uncertainty": {"constant": "0.5"}},
                    "temp": {"unit": "degC"}}})
    out = worker.run(dataset, {"op": "convert_unit", "column": "temp", "to": "K"},
                     {"op": "convert_unit", "column": "alpha", "to": "rad"},
                     {"op": "normalize", "column": "cl", "method": "minmax"})
    assert worker.cells(out["datasetId"], "temp")[0] == "293.15"
    meta = {c["name"]: c for c in out["columns"]}
    assert meta["temp"]["unit"] == "K" and meta["cl"]["unit"] == "1"
    assert float(meta["alpha"]["uncertainty"]["constant"]) == pytest.approx(0.00872664625997)
    error = worker.error("pipeline.run", datasetId=dataset, pipeline={
        "schemaVersion": "1.0", "steps": [{"op": "convert_unit", "column": "temp", "to": "m"}]})
    assert error.code == "unit.incompatible"

    grouped = worker.run(dataset, {"op": "aggregate", "by": ["alpha"], "aggregations": [
        {"column": "cl", "function": "mean", "as": "cl_mean"},
        {"column": "temp", "function": "count", "as": "n"}]})
    assert worker.cells(grouped["datasetId"], "cl_mean") == ["-0.02", "0.19", "0.4", "0.6", "0.9"]
    assert grouped["steps"][0]["groups"][2] == [[3, 4]]

    other = worker.open("run,pressure\n1,101\n2,102\n9,109\n")
    merged = worker.run(dataset, {"op": "merge", "input": "p", "on": [{"left": "run", "right": "run"}]},
                        inputs={"p": other})
    assert merged["rows"] == 2 and merged["steps"][0]["removed"]["no_match"]["count"] == 4
    left = worker.run(dataset, {"op": "merge", "input": "p", "how": "left",
                                "on": [{"left": "run", "right": "run"}]}, inputs={"p": other})
    assert left["rows"] == 6 and worker.cells(left["datasetId"], "pressure")[2] is None

    unique = worker.open("x,y\n0,0\n2,4\n4,8\n")
    out = worker.run(unique, {"op": "resample", "x": "x", "columns": ["y"],
                              "grid": {"start": -1, "stop": 4, "count": 6}})
    assert worker.cells(out["datasetId"], "y") == [None, "0.0", "2.0", "4.0", "6.0", "8.0"]


@pytest.mark.parametrize("step", [
    {"op": "explode"}, {"op": "filter"}, {"op": "filter", "where": "alpha >"},
    {"op": "sort", "by": [{"column": "alpha", "reverse": True}]},
    {"op": "outliers", "column": "alpha", "method": "iqr", "threshold": -1},
    {"op": "resample", "x": "run", "columns": ["cl"]},
])
def test_invalid_pipeline(worker, step):
    config = {"schemaVersion": "1.0", "steps": [step]}
    error = worker.error("pipeline.validate", pipeline=config)
    assert error.code in ("pipeline.invalid", "expression.invalid")


@pytest.mark.parametrize("expression", [
    "__import__('os').system('true')", "alpha.__class__", "open('/etc/passwd')", "eval('1')",
    "alpha[0]", "lambda: 1", "1 ; 2", "(" * 500 + "1" + ")" * 500, "1" + "+1" * 500,
    "-" * 1999 + "1", "'a' * 10000000000 + " * 1 + "alpha", "1 < 2 < 3", "9" * 3000,
])
def test_hostile_expressions(worker, expression):
    dataset = worker.open(DATA)
    error = worker.error("pipeline.run", datasetId=dataset, pipeline={
        "schemaVersion": "1.0", "steps": [{"op": "derive", "name": "z", "expression": expression}]})
    assert error.code in ("expression.invalid", "expression.type", "pipeline.invalid", "data.unknown_column")


def test_huge_powers_are_bounded(worker):
    out = worker.run(worker.open(DATA), {"op": "derive", "name": "z", "expression": "9 ** 9 ** 9"},
                     {"op": "derive", "name": "w", "expression": "exp(exp(exp(alpha + 5)))"})
    assert worker.cells(out["datasetId"], "z") == [None] * 6


def test_dropping_an_uncertainty_column_is_reported(worker):
    dataset = worker.open("x,err\n1,0.1\n2,0.2\n")
    worker("dataset.setMetadata", datasetId=dataset, metadata={"columns": {"x": {"uncertainty": {"column": "err"}}}})
    out = worker.run(dataset, {"op": "select", "columns": ["x"]})
    assert "uncertainty" not in out["columns"][0]
    assert out["steps"][0]["warnings"][0]["code"] == "pipeline.uncertainty_dropped"
    kept = worker("dataset.info", datasetId=dataset)["columns"][0]
    assert kept["uncertainty"] == {"column": "err"}


@pytest.mark.parametrize("expression,reason,count", [
    ("9 ** 9 ** 9 ** 9", "overflow", 3), ("1 / a", "division by zero", 1), ("0 ** (a - 1)", "division by zero", 2),
    ("ln(a)", "logarithm of a non-positive number", 2), ("sqrt(a)", "domain error", 1),
    ("(a - 2) ** 0.5", "domain error", 3), ("exp(1000 * a)", "overflow", 1), ("10 ** (-400 * a * a)", "underflow", 2),
    ("a * 1e-200 * 1e-200", "underflow", 2), ("asin(2 * a)", "domain error", 2),
])
def test_row_errors_are_counted_never_hidden(worker, expression, reason, count):
    dataset = worker.open("a\n1\n0\n-1\n")
    out = worker.run(dataset, {"op": "derive", "name": "z", "expression": expression})
    step = out["steps"][0]
    assert step["flagged"][f"error: {reason}"]["count"] == count
    warning = next(w for w in step["warnings"] if w["message"].startswith(reason))
    assert warning["code"] == "expression.row_error" and warning["count"] == count
    assert worker.cells(out["datasetId"], "z").count(None) >= count
