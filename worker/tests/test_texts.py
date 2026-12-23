"""The text codes: complete, documented, and beside every sentence.

The check of the sentences themselves runs on every result of the suite (textcheck.py).
"""

import re

import pytest
from conftest import REPO, WORKER

from litcius_worker.errors import WorkerError
from litcius_worker.texts import TEXTS, expression_error, render

PACKAGE = WORKER / "litcius_worker"


def sources():
    return {p.name: p.read_text(encoding="utf-8") for p in PACKAGE.glob("*.py") if p.name != "texts.py"}


def test_the_documented_list_is_complete():
    document = (REPO / "docs" / "architecture" / "worker-protocol.md").read_text(encoding="utf-8")
    section = document.split("<!-- text codes -->")[1]
    rows = dict(re.findall(r"^\| `([^`]+)` \| (.*?) \|$", section, re.M))
    assert rows == {code: text.replace("|", "\\|").replace("`", "'") for code, text in TEXTS.items()}


def test_every_code_is_used():
    code = "\n".join(sources().values())
    built = ("weights.sigma_", "expression_error.")
    unused = [c for c in TEXTS if f'"{c}"' not in code and not c.startswith(built)
              # Suffixed by the caller.
              and f'"{c.removesuffix("_linearised")}"' not in code]
    assert not unused


def test_sentences_are_only_written_in_texts():
    pattern = re.compile(r'"message": f?"|"assumptions": \[|warnings\.append\("[A-Z]|warn\([^)]*f"')
    found = {name: pattern.findall(text) for name, text in sources().items()
             # Errors about the request and the start-up failure carry their code in the error.
             if name not in ("server.py", "__main__.py")}
    assert not {name: hits for name, hits in found.items() if hits}


@pytest.mark.parametrize("expression", [
    "1/0", "ln(-1)", "exp(1000)", "exp(-1000)", "sqrt(-1)", "1e308 * 10", "1e-308 * 1e-308",
    "round(1, 0.5)", "asin(2)",
])
def test_row_errors_have_codes(worker, expression):
    dataset = worker.open("x\n1\n")
    out = worker.run(dataset, {"op": "derive", "name": "d", "expression": expression})
    [warning] = [w for w in out["steps"][0]["warnings"] if w["code"] == "expression.row_error"]
    assert warning["errorCode"] != "expression_error.other", warning["error"]
    assert render(warning["errorCode"], warning) == warning["error"]


def test_an_unlisted_row_error_keeps_its_text():
    assert expression_error("something new") == "expression_error.other"
    assert render("expression_error.other", {"error": "something new"}) == "something new"


def test_reason_of_a_fit_that_does_not_converge(worker):
    dataset = worker.open("x,y\n1,2\n2,4.1\n3,8.3\n4,15.9\n")
    with pytest.raises(WorkerError) as caught:
        worker("analysis.fit", datasetId=dataset, model="custom", expression="a*exp(b*x)", x=["x"], y="y",
               parameters=[{"name": "a", "start": 1}, {"name": "b", "start": 5}], maxEvaluations=2)
    details = caught.value.details
    assert details["reasonCode"] == "not_converged.evaluation_limit"
    assert render(details["reasonCode"]) in caught.value.message
    state = details["convergence"]
    assert render(state["messageCode"]) == state["message"]


def test_the_pgfplots_note_for_other_scripts_is_coded(worker):
    dataset = worker.open("x,y\n1,2\n2,3\n")
    config = {"schemaVersion": "1.0", "panels": [{"title": "Ж", "series": [
        {"data": "d", "type": "line", "x": "x", "y": "y"}]}]}
    outputs = [{"format": "pgfplots", "path": str(worker.tmp / "f.tex")}]
    out = worker("plot.render", config=config, datasets={"d": dataset}, outputs=outputs)
    assert any(w["code"] == "plot.pgfplots_unicode" for w in out["warnings"])
