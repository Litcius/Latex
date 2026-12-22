import json
import time


def write_large(tmp_path, rows):
    path = tmp_path / "large.csv"
    path.write_text("x,y\n" + "".join(f"{i},{2 * i + (i % 7) / 10}\n" for i in range(rows)))
    return str(path)


def test_handshake_is_required_and_versioned():
    from conftest import Process

    p = Process()
    try:
        assert p.call("1", "ping")["error"]["code"] == "protocol.handshake_required"
        assert p.call("2", "handshake", protocol={"major": 2})["error"]["code"] == "protocol.version"
        out = p.call("3", "handshake", protocol={"major": 1, "minor": 9})["result"]
        assert out["protocol"] == {"major": 1, "minor": 0} and "pipeline.run" in out["methods"]
    finally:
        p.close()


def test_bad_requests_do_not_kill_the_worker(process):
    for line in (b"not json\n", b"[1]\n", b"{\"id\": 5}\n", b"\xff\xfe\n", b"[" * 100_000 + b"\n",
                 b'{"id":"n","method":"ping","params":{"v":NaN}}\n'):
        process.raw(line)
        assert process.receive()["error"]["code"].startswith("protocol.")
    process.raw(b"x" * (5 * 1024 * 1024) + b"\n")
    assert process.receive()["error"]["code"] == "limit.request_size"
    assert process.call("a", "nothing")["error"]["code"] == "protocol.unknown_method"
    for n, params in enumerate([{}, {"path": 5}, {"path": "/nonexistent"}, {"path": "/\u0000"}]):
        assert process.call(f"b{n}", "dataset.open", **params)["error"]["code"].split(".")[0] in ("request", "file")
    assert process.call("c", "dataset.page", datasetId="d9")["error"]["code"] == "dataset.not_found"
    assert process.call("d", "ping") == {"id": "d", "result": {}}


def test_non_finite_and_surrogates_on_the_wire(process, tmp_path):
    path = tmp_path / "a.csv"
    path.write_text("v\ninf\n1\n2\n", encoding="utf-8")
    opened = process.call("1", "dataset.open", path=str(path))["result"]
    page = process.call("2", "dataset.page", datasetId=opened["datasetId"])["result"]
    assert page["rows"][0]["cells"] == ["inf"]
    out = process.call("3", "dataset.page", datasetId=opened["datasetId"], columns=["\ud800"])
    assert out["error"]["code"] == "data.unknown_column"
    from litcius_worker.server import encode_floats

    assert encode_floats({"a": [float("nan"), float("-inf")]}) == {"a": [{"$float": "NaN"}, {"$float": "-Infinity"}]}


def test_large_tables_are_paged(process, tmp_path):
    dataset = process.call("1", "dataset.open", path=write_large(tmp_path, 5000))["result"]["datasetId"]
    page = process.call("2", "dataset.page", datasetId=dataset, offset=4990, limit=1000)["result"]
    assert page["total"] == 5000 and len(page["rows"]) == 10
    assert process.call("3", "dataset.page", datasetId=dataset, limit=10_000)["error"]


def test_cancel_mid_computation(process, tmp_path):
    dataset = process.call("1", "dataset.open", path=write_large(tmp_path, 100_000))["result"]["datasetId"]
    steps = [{"op": "derive", "name": f"c{i}", "expression": "exp(ln(abs(x) + 1)) + sqrt(abs(y))"}
             for i in range(30)]
    output = tmp_path / "out.csv"
    process.send("job", "pipeline.run", datasetId=dataset, outputPath=str(output),
                 pipeline={"schemaVersion": "1.0", "steps": steps})
    first = process.receive()
    assert first["event"] == "progress" and first["id"] == "job"
    process.send("queued", "dataset.info", datasetId=dataset)
    started = time.monotonic()
    process.send("stop", "cancel", requestId="job")
    seen = {}
    while len(seen) < 3:
        message = process.receive()
        if "event" not in message:
            seen[message["id"]] = message
    assert time.monotonic() - started < 5
    assert seen["stop"]["result"] == {"found": True}
    assert seen["job"]["error"]["code"] == "cancelled"
    assert seen["queued"]["result"]["rows"] == 100_000
    assert not output.exists() and list(tmp_path.glob(".litcius-tmp-*")) == []


def test_shutdown_and_closed_input(process):
    assert process.call("1", "shutdown") == {"id": "1", "result": {}}
    assert process.proc.wait(timeout=10) == 0
    from conftest import Process

    other = Process()
    other.proc.stdin.close()
    assert other.proc.wait(timeout=10) == 0
    other.close()


def test_killed_worker_leaves_files_intact(process, tmp_path):
    source = write_large(tmp_path, 100_000)
    before = open(source, "rb").read()
    dataset = process.call("1", "dataset.open", path=source)["result"]["datasetId"]
    output = tmp_path / "out.csv"
    process.send("job", "pipeline.run", datasetId=dataset, outputPath=str(output), pipeline={
        "schemaVersion": "1.0",
        "steps": [{"op": "derive", "name": f"c{i}", "expression": "exp(x / 100000)"} for i in range(20)]})
    assert process.receive()["event"] == "progress"
    process.proc.kill()
    process.proc.wait(timeout=10)
    assert open(source, "rb").read() == before and not output.exists()


def test_library_output_cannot_reach_the_protocol(tmp_path):
    import subprocess
    import sys

    from conftest import WORKER

    code = ("import os, sys\nfrom litcius_worker.server import claim_stdout\nchannel = claim_stdout()\n"
            "print('noise')\nos.write(1, b'native noise\\n')\nchannel.write(b'{}\\n')\nchannel.flush()\n")
    done = subprocess.run([sys.executable, "-c", code], cwd=WORKER, capture_output=True, check=True)
    assert done.stdout == b"{}\n" and b"native noise" in done.stderr and b"noise" in done.stderr


def test_request_lines_are_the_documented_shape(process):
    process.raw(json.dumps({"id": "x" * 200, "method": "ping"}).encode() + b"\n")
    assert process.receive()["error"]["code"] == "protocol.invalid_request"


def test_missing_runtime_is_reported():
    import os
    import subprocess
    import sys

    from conftest import WORKER

    # -S leaves out site-packages, so NumPy cannot be found.
    done = subprocess.run([sys.executable, "-S", "-m", "litcius_worker"], input=b"", capture_output=True,
                          env={**os.environ, "PYTHONPATH": str(WORKER)}, timeout=20)
    assert done.returncode == 3
    assert json.loads(done.stdout)["error"]["code"] == "runtime.missing_dependency"
