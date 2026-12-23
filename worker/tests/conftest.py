import json
import os
import subprocess
import sys
import threading
from pathlib import Path

import pytest

WORKER = Path(__file__).resolve().parents[1]
REPO = WORKER.parent
FIXTURE = REPO / "protocol" / "fixtures" / "aerodynamics-synthetic"
sys.path.insert(0, str(WORKER))

from litcius_worker.context import Context  # noqa: E402
from litcius_worker.errors import WorkerError  # noqa: E402
from litcius_worker.methods import METHODS, Session  # noqa: E402
from textcheck import check_texts  # noqa: E402


class Direct:
    """Calls the request handlers in process."""

    def __init__(self, tmp_path):
        self.session = Session()
        self.tmp = tmp_path
        self.count = 0

    def __call__(self, name, /, **params):
        result = METHODS[name](self.session, params, Context())
        check_texts(result)
        return result

    def file(self, content, suffix=".csv"):
        self.count += 1
        path = self.tmp / f"input{self.count}{suffix}"
        path.write_bytes(content if isinstance(content, bytes) else content.encode())
        return str(path)

    def open(self, content, suffix=".csv", **options):
        return self("dataset.open", path=self.file(content, suffix), options=options)["datasetId"]

    def cells(self, dataset_id, column):
        page = self("dataset.page", datasetId=dataset_id, columns=[column], limit=1000)
        return [r["cells"][0] for r in page["rows"]]

    def run(self, dataset_id, *steps, **params):
        return self("pipeline.run", datasetId=dataset_id,
                    pipeline={"schemaVersion": "1.0", "steps": list(steps)}, **params)

    def error(self, name, /, **params):
        with pytest.raises(WorkerError) as caught:
            self(name, **params)
        return caught.value


@pytest.fixture
def worker(tmp_path):
    return Direct(tmp_path)


class Process:
    """The real worker over its pipes."""

    def __init__(self):
        env = {**os.environ, "PYTHONPATH": str(WORKER)}
        self.proc = subprocess.Popen([sys.executable, "-m", "litcius_worker"], stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
        self.watchdog = threading.Timer(120, self.proc.kill)
        self.watchdog.start()

    def raw(self, data):
        self.proc.stdin.write(data)
        self.proc.stdin.flush()

    def send(self, request_id, method, **params):
        self.raw(json.dumps({"id": request_id, "method": method, "params": params}).encode() + b"\n")

    def receive(self):
        line = self.proc.stdout.readline()
        assert line, "the worker closed its output"

        def reject(name):
            raise AssertionError(f"bare {name} on the wire")

        return json.loads(line, parse_constant=reject)

    def response(self, request_id, events=None):
        while True:
            message = self.receive()
            if "event" in message:
                if events is not None:
                    events.append(message)
                continue
            assert message["id"] == request_id, message
            return message

    def call(self, request_id, method, **params):
        self.send(request_id, method, **params)
        return self.response(request_id)

    def close(self):
        self.watchdog.cancel()
        if self.proc.poll() is None:
            self.proc.kill()
        self.proc.wait()
        for pipe in (self.proc.stdin, self.proc.stdout, self.proc.stderr):
            try:
                pipe.close()
            except OSError:
                pass


@pytest.fixture
def process():
    p = Process()
    assert "result" in p.call("h", "handshake", protocol={"major": 1, "minor": 0})
    yield p
    p.close()
