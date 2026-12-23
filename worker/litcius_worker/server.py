"""Line-delimited JSON over stdio. See docs/architecture/worker-protocol.md."""

import gc
import json
import math
import os
import queue
import sys
import threading
import traceback

from . import PROTOCOL, __version__
from .context import Context
from .errors import WorkerError
from .methods import METHODS, Session, libraries, run

MAX_REQUEST_BYTES = 4 * 1024 * 1024
MAX_QUEUED = 100


def encode_floats(value):
    """Bare NaN and Infinity are not JSON; they travel as {"$float": name}."""
    if isinstance(value, float) and not math.isfinite(value):
        return {"$float": "NaN" if math.isnan(value) else ("Infinity" if value > 0 else "-Infinity")}
    if isinstance(value, dict):
        return {k: encode_floats(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [encode_floats(v) for v in value]
    return value


def encode(message):
    line = json.dumps(encode_floats(message), ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    # Lone surrogates from hostile input cannot be encoded; they are replaced, never fatal.
    return line.encode("utf-8", "replace") + b"\n"


def _reject(name):
    raise ValueError(f"{name} is not JSON")


class Server:
    def __init__(self, source, sink):
        self.source, self.sink = source, sink
        self.write_lock = threading.Lock()
        self.state_lock = threading.Lock()
        self.jobs = queue.Queue()
        self.contexts = {}
        self.session = Session()
        self.ready = False

    def send(self, message):
        self.write(encode(message))

    def write(self, data):
        with self.write_lock:
            try:
                self.sink.write(data)
                self.sink.flush()
            except (BrokenPipeError, OSError):
                os._exit(0)

    def error(self, request_id, error):
        body = {"code": error.code, "message": error.message}
        if error.details is not None:
            body["details"] = error.details
        self.send({"id": request_id, "error": body})

    def work(self):
        while True:
            job = self.jobs.get()
            if job is None:
                return
            self.run_job(*job)

    def run_job(self, request_id, method, params, ctx):
        short_of_memory = False
        # A request over a large table makes millions of objects and no reference cycles
        # of its own; collecting while it runs only rescans them, and doubles the time.
        gc.disable()
        try:
            ctx.check()
            # Encoding is part of the request: a reply that cannot be made undoes it.
            data = run(self.session, method, params, ctx,
                       lambda result: encode({"id": request_id, "result": result}))
            self.finish(request_id)
            self.write(data)
        except WorkerError as error:
            self.finish(request_id)
            self.error(request_id, error)
        except MemoryError:
            short_of_memory = True
        except Exception as error:
            traceback.print_exc(file=sys.stderr)
            self.finish(request_id)
            self.error(request_id, WorkerError("internal", f"Internal error: {type(error).__name__}."))
        finally:
            gc.enable()
        if short_of_memory:
            # Outside the handler the traceback, and all it held, is gone.
            gc.collect()
            self.finish(request_id)
            self.error(request_id, WorkerError(
                "limit.memory", "Not enough memory for this request. Nothing of it was kept."))

    def finish(self, request_id):
        with self.state_lock:
            self.contexts.pop(request_id, None)

    def cancel_all(self):
        with self.state_lock:
            for ctx in self.contexts.values():
                ctx.cancelled.set()

    def handle_line(self, line):
        """Returns False when the worker should stop."""
        try:
            message = json.loads(line.decode("utf-8"), parse_constant=_reject)
        except (ValueError, RecursionError):
            self.error(None, WorkerError("protocol.parse", "The line is not a JSON document in UTF-8."))
            return True
        if not isinstance(message, dict):
            self.error(None, WorkerError("protocol.invalid_request", "A request is a JSON object."))
            return True
        request_id = message.get("id")
        method = message.get("method")
        params = message.get("params", {})
        if not isinstance(request_id, str) or not 1 <= len(request_id) <= 128 \
                or not isinstance(method, str) or not isinstance(params, dict):
            self.error(request_id if isinstance(request_id, str) else None, WorkerError(
                "protocol.invalid_request", "A request has a string 'id', a 'method' and an object 'params'."))
            return True
        if method == "shutdown":
            self.cancel_all()
            self.jobs.put(None)
            self.worker.join(timeout=5)
            self.send({"id": request_id, "result": {}})
            return False
        if method == "handshake":
            self.handshake(request_id, params)
        elif not self.ready:
            self.error(request_id, WorkerError("protocol.handshake_required", "Send 'handshake' first."))
        elif method == "ping":
            self.send({"id": request_id, "result": {}})
        elif method == "cancel":
            with self.state_lock:
                ctx = self.contexts.get(params.get("requestId") if isinstance(params.get("requestId"), str) else None)
                if ctx:
                    ctx.cancelled.set()
            self.send({"id": request_id, "result": {"found": ctx is not None}})
        elif method not in METHODS:
            self.error(request_id, WorkerError("protocol.unknown_method", f"Unknown method '{method[:64]}'."))
        else:
            self.submit(request_id, method, params)
        return True

    def handshake(self, request_id, params):
        protocol = params.get("protocol")
        if not isinstance(protocol, dict) or protocol.get("major") != PROTOCOL["major"]:
            self.error(request_id, WorkerError("protocol.version", "Unsupported protocol version.",
                                               {"supported": PROTOCOL}))
            return
        self.ready = True
        self.send({"id": request_id, "result": {
            "protocol": PROTOCOL, "worker": {"name": "litcius_worker", "version": __version__},
            "libraries": libraries(), "methods": sorted([*METHODS, "cancel", "handshake", "ping", "shutdown"])}})

    def submit(self, request_id, method, params):
        def progress(stage, done, total):
            event = {"event": "progress", "id": request_id, "stage": stage}
            if total:
                event["done"], event["total"] = done, total
            self.send(event)

        ctx = Context(progress)
        with self.state_lock:
            if request_id in self.contexts:
                problem = WorkerError("protocol.duplicate_id", "A request with this id is still running.")
            elif len(self.contexts) >= MAX_QUEUED:
                problem = WorkerError("limit.queue", "Too many requests are waiting.")
            else:
                problem = None
                self.contexts[request_id] = ctx
        if problem:
            self.error(request_id, problem)
        else:
            self.jobs.put((request_id, method, params, ctx))

    def serve(self):
        self.worker = threading.Thread(target=self.work, daemon=True)
        self.worker.start()
        while True:
            line = self.source.readline(MAX_REQUEST_BYTES + 1)
            if not line:
                break
            if len(line) > MAX_REQUEST_BYTES:
                while line and not line.endswith(b"\n"):
                    line = self.source.readline(MAX_REQUEST_BYTES)
                self.error(None, WorkerError("limit.request_size", "The request line is too long.",
                                             {"maxBytes": MAX_REQUEST_BYTES}))
                continue
            if line.strip() and not self.handle_line(line):
                return
        # The host closed the pipe: stop without finishing pending work.
        self.cancel_all()
        self.jobs.put(None)
        self.worker.join(timeout=5)


def claim_stdout():
    """Keep the protocol channel private; everything else written to fd 1 goes to stderr."""
    sys.stdout.flush()
    channel = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    return channel


def main():
    # No display: figures are only ever written to files.
    os.environ["MPLBACKEND"] = "Agg"
    sink = claim_stdout()
    try:
        Server(sys.stdin.buffer, sink).serve()
    except KeyboardInterrupt:
        pass
    return 0

