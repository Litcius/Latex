"""How much memory a large table needs and how much the machine has. Estimates, not guarantees."""

import os
import sys

# Measured on 1,000,000 rows of 8 numbers (docs/architecture/worker-protocol.md, section 13):
# about 150 MB after start-up, 110 bytes a cell to hold a table, 280 at the peak of a regression.
BASE_BYTES = 150_000_000
PEAK_BYTES_PER_CELL = 280


def estimate(cells):
    return BASE_BYTES + PEAK_BYTES_PER_CELL * cells


def _linux():
    fields = {}
    with open("/proc/meminfo", encoding="ascii") as handle:
        for line in handle:
            key, _, rest = line.partition(":")
            fields[key] = int(rest.split()[0]) * 1024
    available = fields.get("MemAvailable")
    try:
        # A container may allow less than the machine has.
        with open("/sys/fs/cgroup/memory.max", encoding="ascii") as limit, \
                open("/sys/fs/cgroup/memory.current", encoding="ascii") as used:
            left = int(limit.read()) - int(used.read())
        available = left if available is None else min(available, max(left, 0))
    except (OSError, ValueError):
        pass
    return available, fields.get("MemTotal")


def _windows():
    import ctypes

    class Status(ctypes.Structure):
        _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
            (name, ctypes.c_ulonglong) for name in (
                "total", "available", "totalPage", "availablePage", "totalVirtual", "availableVirtual", "extended")]

    status = Status(length=ctypes.sizeof(Status))
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        return None, None
    return status.available, status.total


def physical():
    """(available, total) in bytes; None for what the system does not tell without extra software."""
    try:
        if sys.platform.startswith("linux"):
            return _linux()
        if sys.platform == "win32":
            return _windows()
        return None, os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    except (OSError, ValueError, AttributeError, IndexError):
        return None, None
