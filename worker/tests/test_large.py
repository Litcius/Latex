"""Tables over the normal limit, running out of memory, and what a failed request leaves behind."""

import sys

import openpyxl
import pytest

from litcius_worker import table
from litcius_worker.context import Context
from litcius_worker.methods import Session, run


def csv(rows, columns=3):
    header = ",".join(f"c{j}" for j in range(columns))
    return header + "\n" + "".join(",".join(str(i + j) for j in range(columns)) + "\n" for i in range(rows))


@pytest.fixture
def small_limits(monkeypatch):
    """The rules of the real limits, at a size a test can afford."""
    monkeypatch.setattr(table, "MAX_CELLS", 30)
    monkeypatch.setattr(table, "MAX_ROWS", 20)
    monkeypatch.setattr(table, "HARD_MAX_CELLS", 120)


def xlsx(path, rows):
    book = openpyxl.Workbook()
    book.active.append(["a", "b", "c"])
    for i in range(rows):
        book.active.append([i, i + 1, i + 2])
    book.save(path)
    return str(path)


@pytest.mark.parametrize("kind", ["csv", "json", "xlsx"])
@pytest.mark.parametrize("method", ["dataset.open", "import.preview"])
def test_a_large_table_needs_the_accepted_cell_count(worker, small_limits, kind, method):
    if kind == "csv":
        path = worker.file(csv(15))
    elif kind == "json":
        path = worker.file('{"a":[' + ",".join("1" * 15) + '],"b":[' + ",".join("2" * 15) + '],"c":['
                           + ",".join("3" * 15) + "]}", ".json")
    else:
        path = xlsx(worker.tmp / "t.xlsx", 15)
    error = worker.error(method, path=path)
    assert error.code == "limit.table"
    details = error.details
    assert (details["rows"], details["columns"], details["cells"], details["confirmable"]) == (15, 3, 45, True)
    assert (details["maxCells"], details["hardMaxCells"]) == (30, 120)
    assert details["estimatedMemoryBytes"] > 0
    for name in ("availableMemoryBytes", "totalMemoryBytes"):
        assert details[name] is None or details[name] > 0
    assert worker.error(method, path=path, acceptCells=44).code == "limit.table"
    out = worker(method, path=path, acceptCells=details["cells"])
    assert out["rows"] == 15


def test_too_many_rows_also_needs_it(worker, small_limits):
    path = worker.file(csv(25, 1))
    assert worker.error("dataset.open", path=path).details["cells"] == 25
    assert worker("dataset.open", path=path, acceptCells=25)["rows"] == 25


def test_the_hard_limit_cannot_be_accepted_away(worker, small_limits):
    error = worker.error("dataset.open", path=worker.file(csv(50)), acceptCells=10**9)
    assert error.code == "limit.table" and error.details["cells"] == 150
    assert error.details["confirmable"] is False


def test_results_of_a_large_table_are_allowed(worker, small_limits):
    dataset = worker("dataset.open", path=worker.file(csv(15)), acceptCells=45)["datasetId"]
    out = worker.run(dataset, {"op": "derive", "name": "d", "expression": "c0 * 2"})
    assert out["rows"] == 15
    fit = worker("analysis.regression", datasetId=dataset, model="linear", y="c1", x="c0")
    assert fit["n"] == 15


def test_a_real_table_over_two_million_cells(worker):
    path = worker.file(csv(700_000))
    error = worker.error("dataset.open", path=path)
    assert error.details["cells"] == 2_100_000 and error.details["confirmable"]
    opened = worker("dataset.open", path=path, acceptCells=2_100_000)
    assert opened["rows"] == 700_000
    assert worker.cells(opened["datasetId"], "c2")[:2] == ["2", "3"]


class Full(Exception):
    pass


@pytest.mark.parametrize("method", ["pipeline.run", "plot.render"])
def test_a_request_that_fails_leaves_nothing(tmp_path, method):
    session = Session()
    source = tmp_path / "in.csv"
    source.write_text("x,y\n1,2\n2,3\n")
    dataset = run(session, "dataset.open", {"path": str(source)}, Context())["datasetId"]
    out = tmp_path / "out"
    out.mkdir()
    if method == "pipeline.run":
        params = {"datasetId": dataset, "pipeline": {"schemaVersion": "1.0", "steps": []},
                  "outputPath": str(out / "a.csv")}
    else:
        config = {"schemaVersion": "1.0", "panels": [{"series": [
            {"data": "d", "type": "line", "x": "x", "y": "y"}]}]}
        params = {"config": config, "datasets": {"d": dataset},
                  "outputs": [{"format": f, "path": str(out / f"p.{f}")} for f in ("pdf", "png")]}

    def reply(result):
        raise MemoryError

    with pytest.raises(MemoryError):
        run(session, method, params, Context(), reply)
    assert list(out.iterdir()) == [] and list(session.datasets) == [dataset]


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="needs prlimit to cap the worker's memory")
def test_out_of_memory_is_an_error_and_the_worker_goes_on(process, tmp_path):
    import resource

    large = tmp_path / "large.csv"
    large.write_text(csv(400_000, 5))
    small = tmp_path / "small.csv"
    small.write_text(csv(3))
    opened = process.call("1", "dataset.open", path=str(small))["result"]["datasetId"]
    with open(f"/proc/{process.proc.pid}/status", encoding="ascii") as status:
        size = next(int(line.split()[1]) * 1024 for line in status if line.startswith("VmSize"))
    unlimited = resource.prlimit(process.proc.pid, resource.RLIMIT_AS)
    # Room to read the file but not to hold its two million cells.
    resource.prlimit(process.proc.pid, resource.RLIMIT_AS, (size + 80_000_000, unlimited[1]))
    reply = process.call("2", "dataset.open", path=str(large))
    assert reply["error"]["code"] == "limit.memory", reply
    target = tmp_path / "out.csv"
    pipeline = {"schemaVersion": "1.0", "steps": []}
    assert "result" in process.call("3", "pipeline.run", datasetId=opened, pipeline=pipeline,
                                    outputPath=str(target))
    resource.prlimit(process.proc.pid, resource.RLIMIT_AS, unlimited)
    again = process.call("4", "dataset.open", path=str(large))
    assert again["result"]["rows"] == 400_000
    assert sorted(p.name for p in tmp_path.iterdir()) == ["large.csv", "out.csv", "small.csv"]
