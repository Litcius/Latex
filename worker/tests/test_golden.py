"""Output hashes that every platform must reproduce. A change here changes recorded results."""

import pytest
from test_pipeline import DATA

SOURCE = "t;v;이름\n0,5;1,2E-03;가\n1,5;3,4D+02;\"\"\n2,5;NA;나\n4,0;-7,25;가\n"

CASES = {
    "import": (SOURCE.encode("cp949"), []),
    "arithmetic": (DATA, [
        {"op": "derive", "name": "a", "expression": "ln(abs(alpha) + 2) + log10(run) + exp(-cl) + 1.7 ** cl"},
        {"op": "derive", "name": "b", "expression": "sqrt(run) / 3 + alpha % 4 - round(cl * 7, 3)"},
    ]),
    "statistics": (DATA, [
        {"op": "missing", "strategy": "fill_mean", "columns": ["temp"]},
        {"op": "normalize", "column": "cl", "method": "zscore"},
        {"op": "aggregate", "by": ["alpha"], "aggregations": [
            {"column": "cl", "function": "std", "as": "spread"}, {"column": "temp", "function": "median", "as": "m"},
            {"column": "temp", "function": "sum", "as": "s"}]},
    ]),
    "units": (DATA, [
        {"op": "convert_unit", "column": "alpha", "from": "deg", "to": "rad"},
        {"op": "convert_unit", "column": "temp", "from": "degC", "to": "degF"},
        {"op": "resample", "x": "run", "columns": ["cl", "alpha"], "grid": {"start": 1, "stop": 6, "count": 17}},
    ]),
}

GOLDEN = {
    "arithmetic": "sha256:a743e2da04f21e03063aff8b731fc1bc5d3b6c48e4bf71660facd940a9c77b52",
    "import": "sha256:dedde91752c982c365c57e51b56a12f52bf585f3966517c4af63cb46c75b7c8b",
    "statistics": "sha256:6b2d60504748311bd0714f22fd6301bb7a04d98a446ac25ec2a77e6c77e61bc4",
    "units": "sha256:eafdea4125ee730b2369fa0c5f1e8c834cc0bec05c386aae3bbb5a3c9f1fc2b5",
}


@pytest.mark.parametrize("name", sorted(CASES))
def test_golden(worker, name):
    content, steps = CASES[name]
    out = worker.run(worker.open(content), *steps)
    assert out["platformSensitive"] is False
    assert out["outputHash"] == GOLDEN[name]
