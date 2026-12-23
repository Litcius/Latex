import threading
import time

from .errors import Cancelled


class Context:
    """Cancellation flag and progress sink of one request."""

    def __init__(self, emit=None):
        self.accept_cells = 0  # cells of a large table the user agreed to open
        self.outputs = []  # files this request has created
        self.cancelled = threading.Event()
        self._emit = emit
        self._last = 0.0

    def check(self):
        if self.cancelled.is_set():
            raise Cancelled()

    def progress(self, stage, done=0, total=0):
        self.check()
        now = time.monotonic()
        if self._emit and (now - self._last >= 0.1):
            self._last = now
            self._emit(stage, done, total)

    def tick(self, stage, i, total=0, every=1024):
        if i % every == 0:
            self.progress(stage, i, total)
