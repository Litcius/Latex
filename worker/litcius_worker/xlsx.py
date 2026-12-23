"""XLSX reading. Cached formula results only; macros and links are never followed."""

import datetime
import io
import zipfile

from .errors import WorkerError
from .importer import DEFAULT_MISSING, MAX_CELL_CHARS, build_table, issue, regular_rows
from .table import HARD_MAX_CELLS, MAX_COLUMNS, check_size, fits

MAX_ENTRIES = 2_000
MAX_UNPACKED = 1024 * 1024 * 1024
MAX_RATIO = 200


def inspect_zip(data, ctx):
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
        entries = archive.infolist()
        if len(entries) > MAX_ENTRIES:
            raise WorkerError("limit.archive", "The workbook has too many parts.")
        total = sum(e.file_size for e in entries)
        if total > MAX_UNPACKED or (total > 10_000_000 and total > MAX_RATIO * len(data)):
            raise WorkerError("limit.archive", "The workbook unpacks to an unreasonable size.",
                              {"unpackedBytes": total, "maxBytes": MAX_UNPACKED})
        for entry in entries:
            ctx.check()
            if not entry.filename.lower().endswith((".xml", ".rels", ".vml")):
                continue
            tail = b""
            with archive.open(entry) as part:
                first = True
                while chunk := part.read(1 << 20):
                    # The entity search below reads bytes, so wide encodings are refused.
                    if first and (chunk[:2] in (b"\xff\xfe", b"\xfe\xff") or b"\x00" in chunk[:4]):
                        raise WorkerError("import.unsafe_xml", "UTF-16 and UTF-32 XML parts are not accepted.")
                    first = False
                    window = tail + chunk
                    if b"<!DOCTYPE" in window or b"<!ENTITY" in window:
                        raise WorkerError("import.unsafe_xml", "The workbook declares XML entities.")
                    tail = chunk[-16:]
    except (WorkerError, MemoryError):
        raise
    except Exception:
        raise WorkerError("import.malformed", "The file is not a readable XLSX workbook.") from None


def _text(value):
    if value is None:
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        return repr(value)
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return value.isoformat()
    text = str(value)
    if len(text) > MAX_CELL_CHARS:
        raise WorkerError("limit.cell", "A cell is too long.")
    return text


def _sheet_rows(data, sheet, formulas, ctx):
    import openpyxl

    book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=not formulas,
                                  keep_links=False)
    try:
        names = [ws.title for ws in book.worksheets]
        if not names:
            raise WorkerError("import.empty", "The workbook has no sheets.")
        if sheet is not None and sheet not in names:
            raise WorkerError("import.unknown_sheet", f"There is no sheet '{sheet}'.", {"sheets": names})
        name = sheet if sheet is not None else names[0]
        ws = book[name]
        ws.reset_dimensions()
        cells = 0
        for number, row in enumerate(ws.iter_rows(), 1):
            ctx.tick("read", number, every=256)
            cells += len(row) + 1
            # A sheet may hold far more empty cells than data; this only bounds the work.
            if number > HARD_MAX_CELLS or len(row) > MAX_COLUMNS or cells > 2 * HARD_MAX_CELLS:
                raise WorkerError("limit.table", "The sheet is too large.", {"hardMaxCells": HARD_MAX_CELLS})
            yield names, name, number, row
    finally:
        book.close()


def read_xlsx(data, options, ctx):
    inspect_zip(data, ctx)
    skip = options.get("skipLines", 0)
    issues, rows, errors, sheets, name = [], [], [], [], None
    chosen = "sheet" in options
    filled, width, first, kept = 0, 0, None, True
    try:
        for sheets, name, number, row in _sheet_rows(data, options.get("sheet"), False, ctx):
            if number <= skip:
                continue
            values = [_text(c.value) for c in row]
            for j, cell in enumerate(row):
                if cell.data_type == "e":
                    errors.append([number, j + 1])
            while values and values[-1] is None:
                values.pop()
            filled, width = filled + bool(values), max(width, len(values))
            if first is None and values:
                first = values
            # One row may be the header.
            kept = kept and fits(filled - 1, width, ctx.accept_cells)
            if kept:
                rows.append((number, values))
            else:
                rows.clear()
        if not kept:
            header = options.get("header")
            if header is None:
                header = _is_header(first)
            check_size(filled - bool(header), width, ctx.accept_cells, confirmable=True)
            raise WorkerError("limit.table", "The sheet is too large.", {"hardMaxCells": HARD_MAX_CELLS})
        missing_cache = []
        for _, _, number, row in _sheet_rows(data, name, True, ctx):
            for j, cell in enumerate(row):
                if cell.data_type == "f" and number > skip:
                    values = rows[number - skip - 1][1]
                    if j >= len(values) or values[j] is None:
                        missing_cache.append([number, j + 1])
    except (WorkerError, MemoryError):
        raise
    except Exception as error:
        raise WorkerError("import.malformed", f"The workbook cannot be read: {type(error).__name__}.") from None
    width = max((len(v) for _, v in rows), default=0)
    while rows and not rows[-1][1]:
        rows.pop()
    # A short row in a sheet means empty cells, not a damaged record.
    full = [(n, v + [None] * (width - len(v)) if v else []) for n, v in rows]
    empty = [n for n, v in full if not v]
    if not width:
        raise WorkerError("import.empty", "The sheet is empty.")
    header = options.get("header")
    if header is None:
        header = _is_header(next((r for r in rows if r[1]), (0, []))[1])
    options = {**options, "header": header, "sheet": name, "decimal": options.get("decimal", ".")}
    options.setdefault("unitsRow", False)
    options.setdefault("missingValues", DEFAULT_MISSING)
    if missing_cache:
        issues.append(issue("import.formula_without_value", "ambiguity",
                            count=len(missing_cache), cells=missing_cache[:100]))
    if errors:
        issues.append(issue("import.cell_errors", "ambiguity",
                            count=len(errors), cells=errors[:100]))
    if len(sheets) > 1 and not chosen:
        issues.append(issue("import.sheet"))
    del rows
    names, units, body = regular_rows(iter(full), header, options, issues, ctx)
    del full
    if empty:
        issues.append(issue("import.empty_rows", count=len(empty),
                            rows=empty[:100]))
    names = [n if n is not None else "" for n in names]
    units = None if units is None else [u or "" for u in units]
    table, suggested = build_table(names, body, options, issues, ctx, units)
    return table, options, issues, {"suggestedUnits": suggested, "sheets": sheets}


def _is_header(first):
    return all(isinstance(t, str) and _not_number(t) for t in first or [] if t is not None)


def _not_number(text):
    try:
        float(text)
    except ValueError:
        return True
    return False
