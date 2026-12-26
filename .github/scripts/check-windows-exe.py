"""Fails if a 64-bit Windows program has 32-bit base relocations.

GNU ld before 2.44 writes them onto the offsets of thread-local variables. They
do nothing at the preferred address, so Wine and a look at the file show no
fault, but Windows loads programs elsewhere and the first such access crashes.
"""

import struct
import sys


def bad_relocations(path: str) -> int:
    with open(path, "rb") as file:
        data = file.read()
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    optional = pe + 24
    if data[pe : pe + 4] != b"PE\0\0" or struct.unpack_from("<H", data, optional)[0] != 0x20B:
        raise ValueError("not a 64-bit Windows program")
    count = struct.unpack_from("<H", data, pe + 6)[0]
    table = optional + struct.unpack_from("<H", data, pe + 20)[0]
    address, size = struct.unpack_from("<II", data, optional + 112 + 5 * 8)
    if not size:
        raise ValueError("no base relocations")
    for i in range(count):
        length, start, raw, at = struct.unpack_from("<IIII", data, table + 40 * i + 8)
        if start <= address < start + max(length, raw):
            at += address - start
            break
    else:
        raise ValueError("base relocations are outside every section")
    end, bad = at + size, 0
    while at + 8 <= end:
        block = struct.unpack_from("<I", data, at + 4)[0]
        if block < 8:
            break
        entries = struct.unpack_from(f"<{(block - 8) // 2}H", data, at + 8)
        bad += sum(entry >> 12 == 3 for entry in entries)
        at += block
    return bad


failed = not sys.argv[1:]
for name in sys.argv[1:]:
    found = bad_relocations(name)
    print(f"{name}: {found} 32-bit base relocations")
    failed |= found > 0
sys.exit(1 if failed else 0)
