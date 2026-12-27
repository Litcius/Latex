"""Fails if a 64-bit Windows program has 32-bit base relocations.

GNU ld before 2.44 writes them onto the offsets of thread-local variables. They
do nothing at the preferred address, so Wine and a look at the file show no
fault, but Windows loads programs elsewhere and the first such access crashes.

    check-windows-exe.py PROGRAM...
    check-windows-exe.py --move PROGRAM COPY   writes a copy that prefers another
        address, relocated as Windows would do it, for a trial under Wine
"""

import struct
import sys


SLIDE = 0x12340000
HIGHLOW, DIR64 = 3, 10


def sections(data: bytes, pe: int) -> list[tuple[int, int, int, int]]:
    count = struct.unpack_from("<H", data, pe + 6)[0]
    table = pe + 24 + struct.unpack_from("<H", data, pe + 20)[0]
    return [struct.unpack_from("<IIII", data, table + 40 * i + 8) for i in range(count)]


def relocations(data: bytes) -> list[tuple[int, int]]:
    """The type and the place in the file of every base relocation."""
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    if data[pe : pe + 4] != b"PE\0\0" or struct.unpack_from("<H", data, pe + 24)[0] != 0x20B:
        raise ValueError("not a 64-bit Windows program")
    parts = sections(data, pe)

    def place(address: int) -> int:
        for length, start, raw, at in parts:
            if start <= address < start + max(length, raw):
                return at + address - start
        raise ValueError(f"{address:#x} is outside every section")

    address, size = struct.unpack_from("<II", data, pe + 24 + 112 + 5 * 8)
    if not size:
        raise ValueError("no base relocations")
    at = place(address)
    end, found = at + size, []
    while at + 8 <= end:
        page, block = struct.unpack_from("<II", data, at)
        if block < 8:
            break
        for entry in struct.unpack_from(f"<{(block - 8) // 2}H", data, at + 8):
            if entry >> 12:
                found.append((entry >> 12, place(page + (entry & 0xFFF))))
        at += block
    return found


def read(path: str) -> bytes:
    with open(path, "rb") as file:
        return file.read()


def move(source: str, target: str) -> None:
    data = bytearray(read(source))
    base = struct.unpack_from("<I", data, 0x3C)[0] + 24 + 24
    for kind, at in [*relocations(data), (DIR64, base)]:
        shape = {HIGHLOW: "<I", DIR64: "<Q"}[kind]
        value = struct.unpack_from(shape, data, at)[0] + SLIDE
        struct.pack_into(shape, data, at, value % (1 << 8 * struct.calcsize(shape)))
    with open(target, "wb") as file:
        file.write(data)


arguments = sys.argv[1:]
if arguments[:1] == ["--move"]:
    move(*arguments[1:])
    sys.exit(0)
failed = not arguments
for name in arguments:
    bad = sum(kind == HIGHLOW for kind, _ in relocations(read(name)))
    print(f"{name}: {bad} 32-bit base relocations")
    failed |= bad > 0
sys.exit(1 if failed else 0)
