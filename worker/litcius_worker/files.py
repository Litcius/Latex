import hashlib
import os
import stat
import uuid

from .errors import WorkerError

MAX_FILE_BYTES = 256 * 1024 * 1024


def read_input(path, expected_hash=None, limit=MAX_FILE_BYTES):
    """Read a regular file once, read-only; returns (bytes, 'sha256:...')."""
    if not isinstance(path, str) or not os.path.isabs(path):
        raise WorkerError("file.path", "An absolute file path is required.")
    try:
        if not stat.S_ISREG(os.stat(path).st_mode):
            raise WorkerError("file.not_regular", "Only regular files can be read.")
        with open(path, "rb") as handle:
            data = handle.read(limit + 1)
    except OSError as error:
        raise WorkerError("file.read", f"The file cannot be read: {error.strerror}.") from None
    except ValueError:
        raise WorkerError("file.path", "The path is not valid.") from None
    if len(data) > limit:
        raise WorkerError("limit.file_size", "The file is too large.", {"maxBytes": limit})
    digest = "sha256:" + hashlib.sha256(data).hexdigest()
    if expected_hash is not None and digest != expected_hash:
        raise WorkerError("file.changed", "The file differs from the expected content hash.",
                          {"expected": expected_hash, "actual": digest})
    return data, digest


def write_new(path, chunks):
    """Write a file that must not exist yet; returns (hash, size)."""
    if not isinstance(path, str) or not os.path.isabs(path):
        raise WorkerError("file.path", "An absolute output path is required.")
    if os.path.lexists(path):
        raise WorkerError("file.exists", "The output file already exists; the worker never overwrites.")
    temp = os.path.join(os.path.dirname(path), f".litcius-tmp-{uuid.uuid4().hex}")
    digest, size = hashlib.sha256(), 0
    try:
        with open(temp, "xb") as handle:
            for chunk in chunks:
                handle.write(chunk)
                digest.update(chunk)
                size += len(chunk)
            handle.flush()
            os.fsync(handle.fileno())
        if os.path.lexists(path):
            raise WorkerError("file.exists", "The output file already exists.")
        os.replace(temp, path)
    except OSError as error:
        raise WorkerError("file.write", f"The file cannot be written: {error.strerror}.") from None
    finally:
        if os.path.lexists(temp):
            os.remove(temp)
    return "sha256:" + digest.hexdigest(), size
