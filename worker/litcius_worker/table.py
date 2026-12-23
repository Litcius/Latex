"""In-memory columnar table and its canonical text form."""

import hashlib
import math
import re
from dataclasses import dataclass, field
from decimal import Context as DecimalContext
from decimal import Decimal
from itertools import repeat

from . import memory
from .errors import WorkerError

TYPES = ("number", "integer", "boolean", "text")
MAX_ROWS = 1_000_000
MAX_COLUMNS = 2_000
MAX_CELLS = 2_000_000
# A larger table is opened only when the host says the user accepted its size.
HARD_MAX_CELLS = 10_000_000

# Data values are treated as the decimal numbers they were written as.
DEC = DecimalContext(prec=60)

NUMBER_RE = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eEdD][+-]?[0-9]{1,4})?")
INTEGER_RE = re.compile(r"[+-]?[0-9]{1,100}")
INFINITY_RE = re.compile(r"([+-]?)(?:inf|infinity)", re.IGNORECASE)


def format_value(value):
    """Canonical cell text; None means missing."""
    if value is None:
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        if math.isnan(value):
            return None
        return repr(value)
    return str(value)


def has_leading_zero(token):
    digits = token.lstrip("+-")
    return len(digits) > 1 and digits[0] == "0" and digits[1].isdigit()


def parse_cell(token, kind, decimal="."):
    """(value, canonical text) of a non-missing token, or None if it is not of this kind."""
    if kind == "text":
        return token, token
    stripped = token.strip()
    if kind == "boolean":
        low = stripped.lower()
        if low in ("true", "false"):
            return low == "true", low
        return None
    if len(stripped) > 100:
        return None
    if decimal == ",":
        if "." in stripped:
            return None
        stripped = stripped.replace(",", ".")
    if kind == "integer":
        if not INTEGER_RE.fullmatch(stripped):
            return None
        value = int(stripped)
        return value, str(value)
    match = INFINITY_RE.fullmatch(stripped)
    if match:
        text = ("-" if match.group(1) == "-" else "") + "inf"
        return float(text), text
    if not NUMBER_RE.fullmatch(stripped):
        return None
    text = stripped.lstrip("+").replace("D", "e").replace("d", "e").replace("E", "e")
    value = float(text)
    if math.isinf(value):
        return None
    # Most tokens are already canonical; keep one string rather than two.
    if text[0] != "." and text[-1] != "." and not text.startswith("-.") and ".e" not in text:
        return value, token if text == token else text
    sign = "-" if text.startswith("-") else ""
    body = text[len(sign):]
    if body.startswith("."):
        body = "0" + body
    mantissa, e, exponent = body.partition("e")
    out = sign + mantissa.rstrip(".") + e + exponent
    return value, out


def is_number(token, decimal="."):
    """Whether parse_cell would read a non-missing token as a number, without building its text."""
    stripped = token.strip()
    if len(stripped) > 100:
        return False
    if decimal == ",":
        if "." in stripped:
            return False
        stripped = stripped.replace(",", ".")
    if not NUMBER_RE.fullmatch(stripped):
        return INFINITY_RE.fullmatch(stripped) is not None
    # At most 100 digits: only an exponent can overflow.
    if "e" in stripped or "E" in stripped or "d" in stripped or "D" in stripped:
        return not math.isinf(float(stripped.replace("D", "e").replace("d", "e")))
    return True


def to_decimal(value, text=None):
    """The exact decimal a cell stands for (source digits where known)."""
    if isinstance(value, int):
        return Decimal(int(value))
    if text is not None and text[-1:].isdigit():
        return DEC.create_decimal(text)
    return Decimal(repr(value))


@dataclass
class Column:
    name: str
    type: str
    values: list
    texts: list
    unit: str = None
    description: str = None
    uncertainty: dict = None

    @classmethod
    def computed(cls, name, kind, values, **meta):
        values = [None if isinstance(v, float) and math.isnan(v) else v for v in values]
        return cls(name, kind, values, [format_value(v) for v in values], **meta)

    def take(self, indices):
        return Column(self.name, self.type, [self.values[i] for i in indices],
                      [self.texts[i] for i in indices], self.unit, self.description,
                      self.uncertainty)

    def meta(self):
        out = {"name": self.name, "type": self.type}
        for key in ("unit", "description", "uncertainty"):
            if getattr(self, key) is not None:
                out[key] = getattr(self, key)
        return out

    def decimal(self, i):
        value = self.values[i]
        if value is None or (isinstance(value, float) and not math.isfinite(value)):
            return None
        return to_decimal(value, self.texts[i])

    def require_numeric(self):
        if self.type not in ("number", "integer"):
            raise WorkerError("data.not_numeric", f"Column '{self.name}' is {self.type}, not numeric.",
                              {"column": self.name, "type": self.type})


@dataclass
class Table:
    columns: list
    row_ids: list = field(default_factory=list)

    @property
    def rows(self):
        return len(self.row_ids)

    def names(self):
        return [c.name for c in self.columns]

    def column(self, name):
        for c in self.columns:
            if c.name == name:
                return c
        raise WorkerError("data.unknown_column", f"There is no column named '{name}'.",
                          {"column": name, "columns": self.names()})

    def take(self, indices):
        return Table([c.take(indices) for c in self.columns], [self.row_ids[i] for i in indices])

    def check_size(self, accept=0):
        check_size(self.rows, len(self.columns), accept)

    def copy(self):
        return Table(list(self.columns), list(self.row_ids))


def is_large(rows, columns):
    return rows > MAX_ROWS or rows * columns > MAX_CELLS


def fits(rows, columns, accept=0):
    """Whether a table may be held; accept is the number of cells the user agreed to."""
    return columns <= MAX_COLUMNS and (
        not is_large(rows, columns) or rows * columns <= min(accept, HARD_MAX_CELLS))


def check_size(rows, columns, accept=0, confirmable=False):
    """confirmable: the caller takes 'acceptCells', so say what the user has to decide."""
    if fits(rows, columns, accept):
        return
    details = {"maxRows": MAX_ROWS, "maxColumns": MAX_COLUMNS, "maxCells": MAX_CELLS}
    if confirmable and columns <= MAX_COLUMNS:
        available, total = memory.physical()
        details.update(rows=rows, columns=columns, cells=rows * columns, hardMaxCells=HARD_MAX_CELLS,
                       confirmable=rows * columns <= HARD_MAX_CELLS,
                       estimatedMemoryBytes=memory.estimate(rows * columns),
                       availableMemoryBytes=available, totalMemoryBytes=total)
    raise WorkerError("limit.table", f"Table of {rows} rows and {columns} columns is too large.", details)


def _quote(text):
    if text is None:
        return ""
    # Plain `in` tests: this runs for every cell that is written or hashed.
    if text == "" or text != text.strip() or "," in text or '"' in text or "\r" in text or "\n" in text:
        return '"' + text.replace('"', '""') + '"'
    return text


def csv_chunks(table, ctx):
    """Canonical CSV: UTF-8, LF, comma, missing = empty, empty text = ""."""
    single = len(table.columns) == 1
    yield (",".join(_quote(c.name) for c in table.columns) + "\n").encode()
    lines = []
    rows = zip(*[map(_quote, c.texts) for c in table.columns], strict=True) if table.columns \
        else repeat((), table.rows)
    for i, row in enumerate(rows):
        line = ",".join(row)
        lines.append('""' if single and line == "" and table.columns[0].type == "text" else line)
        if len(lines) == 4096:
            ctx.progress("serialise", i, table.rows)
            yield ("\n".join(lines) + "\n").encode()
            lines = []
    if lines:
        yield ("\n".join(lines) + "\n").encode()


def table_hash(table, ctx):
    digest = hashlib.sha256()
    for chunk in csv_chunks(table, ctx):
        digest.update(chunk)
    return "sha256:" + digest.hexdigest()


def ranges(ids):
    """Exact compact form of row numbers: inclusive [first, last] pairs in the given order."""
    out = []
    for i in ids:
        if out and i == out[-1][1] + 1:
            out[-1][1] = i
        else:
            out.append([i, i])
    return out
