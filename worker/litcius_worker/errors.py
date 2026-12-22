class WorkerError(Exception):
    """An expected failure with a stable code that the host can act on."""

    def __init__(self, code, message, details=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details


class Cancelled(WorkerError):
    def __init__(self):
        super().__init__("cancelled", "The request was cancelled.")
