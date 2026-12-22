"""Detection and reading of tabular files. Detection proposes; the caller's options decide."""

import codecs
import csv
import io
import json
import re
from array import array

from .errors import WorkerError
from .units import TABLE as UNITS
from .table import (INFINITY_RE, INTEGER_RE, MAX_CELLS, MAX_COLUMNS, MAX_ROWS, NUMBER_RE, TYPES,
                    Column, Table, check_size, has_leading_zero, parse_cell)

DEFAULT_MISSING = ["", "NA", "N/A", "NaN", "nan", "NULL", "null"]
SENTINELS = {"-", "--", "?", "-999", "-9999", "#N/A", "n/a", "none", "None", "."}
DELIMITERS = ["\t", ";", ",", "|", "whitespace"]
ENCODINGS = ["utf-8", "utf-8-sig", "utf-16", "utf-16-le", "utf-16-be", "cp949", "cp1252", "latin-1"]
COMMENTS = ("#", "%", "//")
SAMPLE_LINES = 200
MAX_CELL_CHARS = 32_768
MAX_ISSUE_ROWS = 100

OPTION_KEYS = {"format", "encoding", "delimiter", "quote", "decimal", "header", "unitsRow",
               "skipLines", "commentPrefix", "missingValues", "columnTypes", "badRows",
               "badValues", "sheet"}


def issue(code, message, severity="warning", **extra):
    return {"code": code, "severity": severity, "message": message, **extra}


def check_options(options):
    unknown = sorted(set(options) - OPTION_KEYS)
    if unknown:
        raise WorkerError("request.invalid_params", f"Unknown import options: {', '.join(unknown)}.")
    rules = {
        "format": lambda v: v in ("delimited", "xlsx", "json"),
        "encoding": lambda v: v in ENCODINGS,
        "delimiter": lambda v: v == "whitespace" or (isinstance(v, str) and len(v) == 1
                                                     and v not in '"\r\n'),
        "quote": lambda v: v in ('"', "'", ""),
        "decimal": lambda v: v in (".", ","),
        "header": lambda v: isinstance(v, bool),
        "unitsRow": lambda v: isinstance(v, bool),
        "skipLines": lambda v: type(v) is int and 0 <= v <= 100_000,
        "commentPrefix": lambda v: isinstance(v, str) and len(v) <= 8,
        "missingValues": lambda v: isinstance(v, list) and len(v) <= 100
        and all(isinstance(t, str) for t in v),
        "columnTypes": lambda v: isinstance(v, list) and all(
            isinstance(c, dict) and type(c.get("index")) is int and c.get("type") in TYPES for c in v),
        "badRows": lambda v: v in ("error", "exclude"),
        "badValues": lambda v: v in ("error", "missing"),
        "sheet": lambda v: isinstance(v, str),
    }
    for key, value in options.items():
        if not rules[key](value):
            raise WorkerError("request.invalid_params", f"Invalid import option '{key}'.",
                              {"option": key})


def detect_encoding(data):
    if data.startswith(codecs.BOM_UTF8):
        return "utf-8-sig", None
    if data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        return "utf-16", None
    if b"\x00" in data[:4096]:
        even, odd = data[0:4096:2].count(0), data[1:4096:2].count(0)
        name = "utf-16-le" if odd > even else "utf-16-be"
        return name, issue("import.encoding_guess", f"No byte order mark; {name} is a guess.",
                           "ambiguity", option="encoding", candidates=["utf-16-le", "utf-16-be"])
    try:
        data.decode("utf-8")
        return "utf-8", None
    except UnicodeDecodeError:
        pass
    try:
        text = data.decode("cp949")
    except UnicodeDecodeError:
        raise WorkerError("import.encoding", "The encoding was not recognised; choose it explicitly.",
                          {"candidates": ENCODINGS}) from None
    hangul = any("\uac00" <= ch <= "\ud7a3" for ch in text[:100_000])
    return "cp949", issue("import.encoding_guess", "Not valid UTF-8; CP949 decodes the file.",
                          "warning" if hangul else "ambiguity", option="encoding",
                          candidates=["cp949", "cp1252", "latin-1"])


def decode(data, encoding):
    try:
        text = data.decode(encoding)
    except UnicodeDecodeError as error:
        raise WorkerError("import.encoding", f"The file is not valid {encoding}.",
                          {"byteOffset": error.start}) from None
    text = text.removeprefix("\ufeff")
    if "\x00" in text:
        raise WorkerError("import.binary", "The file contains NUL characters; it is not a text table.")
    return text


def split_records(text, delimiter, quote, ctx, limit=None):
    """Yield (line number, fields). Blank lines yield an empty field list."""
    csv.field_size_limit(MAX_CELL_CHARS)
    stream = io.StringIO(text, newline="")
    if delimiter == "whitespace":
        for number, line in enumerate(stream, 1):
            ctx.tick("parse", number)
            fields = line.split()
            if any(len(f) > MAX_CELL_CHARS for f in fields):
                raise WorkerError("limit.cell", "A cell is too long.", {"line": number})
            yield number, fields
            if limit and number >= limit:
                return
        return
    kwargs = {"delimiter": delimiter, "strict": True}
    if quote:
        kwargs["quotechar"] = quote
    else:
        kwargs["quoting"] = csv.QUOTE_NONE
    reader = csv.reader(stream, **kwargs)
    count = 0
    while True:
        start = reader.line_num + 1
        try:
            fields = next(reader)
        except StopIteration:
            return
        except csv.Error as error:
            raise WorkerError("import.malformed", f"Malformed text near line {start}: {error}.",
                              {"line": start}) from None
        count += 1
        ctx.tick("parse", count)
        yield start, fields
        if limit and count >= limit:
            return


def leading_comments(text):
    lines = 0
    prefix = None
    for line in io.StringIO(text):
        stripped = line.strip()
        found = next((p for p in COMMENTS if stripped.startswith(p)), None)
        if not found:
            break
        prefix = prefix or found
        lines += 1
    return lines, prefix


def records(text, options, ctx, limit=None):
    """Records after skipped and comment lines."""
    skip = options.get("skipLines", 0)
    prefix = options.get("commentPrefix")
    for number, fields in split_records(text, options["delimiter"], options.get("quote", '"'), ctx, limit):
        if number <= skip:
            continue
        if prefix and fields and fields[0].lstrip().startswith(prefix):
            continue
        yield number, fields


def detect_delimiter(text, options, ctx):
    scores = {}
    for candidate in DELIMITERS:
        try:
            trial = {**options, "delimiter": candidate}
            widths = [len(f) for _, f in records(text, trial, ctx, SAMPLE_LINES) if f]
        except WorkerError as error:
            if error.code == "cancelled":
                raise
            continue
        if not widths:
            continue
        mode = max(set(widths), key=widths.count)
        if mode > 1:
            scores[candidate] = (widths.count(mode) / len(widths), mode)
    if not scores:
        return ",", None
    good = [d for d in DELIMITERS if d in scores and scores[d][0] >= 0.9]
    if not good:
        best = max(scores, key=lambda d: scores[d])
        return best, issue("import.delimiter_uncertain", "No delimiter splits the rows consistently.",
                           "ambiguity" if len(scores) > 1 else "warning", option="delimiter",
                           candidates=list(scores))
    # Tab and semicolon are unlikely to occur by accident, so they win over comma and blanks.
    best = good[0]
    others = [d for d in good[1:] if d != "whitespace"]
    if others and best not in ("\t", ";"):
        return best, issue("import.delimiter_ambiguous", "Several delimiters fit this file.",
                           "ambiguity", option="delimiter", candidates=good)
    return best, None


def is_numberish(token, decimal):
    token = token.strip()
    if decimal == ",":
        token = token.replace(",", ".")
    return bool(NUMBER_RE.fullmatch(token) or INFINITY_RE.fullmatch(token))


def detect_decimal(rows, delimiter, missing):
    comma = dot = grouped = 0
    for fields in rows:
        for token in fields:
            token = token.strip()
            if token in missing:
                continue
            if "," in token and is_numberish(token, ","):
                comma += 1
                if re.fullmatch(r"[+-]?[1-9][0-9]{0,2},[0-9]{3}", token):
                    grouped += 1
            elif "." in token and NUMBER_RE.fullmatch(token):
                dot += 1
    if not comma or delimiter == ",":
        return ".", None
    if dot:
        return ".", issue("import.decimal_mixed", "Both decimal points and decimal commas occur.",
                          "ambiguity", option="decimal", candidates=[".", ","])
    if grouped == comma:
        return ",", issue("import.decimal_or_thousands",
                          "Commas may be thousands separators; they are read as decimal commas.",
                          "ambiguity", option="decimal", candidates=[",", "."])
    return ",", None


def detect_header(rows, decimal, missing):
    """(header, units row, issue)."""
    def numeric(token):
        return is_numberish(token, decimal)

    if not rows:
        return False, False, None
    first = [t.strip() for t in rows[0]]
    if any(numeric(t) for t in first):
        return False, False, None
    body = [[t.strip() for t in row] for row in rows[1:21]]

    def column_numeric(j, start):
        tokens = [r[j] for r in body[start:] if j < len(r) and r[j] not in missing]
        return bool(tokens) and all(numeric(t) for t in tokens)

    def unit_like(token):
        return token in missing or token in ("-", "%") or token in UNITS \
            or bool(re.fullmatch(r"\(.{0,40}\)|\[.{0,40}\]", token))

    units = len(body) > 1 and all(unit_like(t) for t in body[0]) and any(
        t not in missing and column_numeric(j, 1) for j, t in enumerate(body[0]))
    if units:
        return True, True, issue("import.units_row", "The second row looks like a row of units.",
                                 option="unitsRow")
    if any(column_numeric(j, 0) for j in range(len(first))):
        return True, False, None
    return True, False, issue("import.header_uncertain",
                              "All columns are text; the first row may or may not be a header.",
                              "ambiguity", option="header", candidates=[True, False])


def infer_type(tokens, decimal):
    if not tokens:
        return "text", None
    if all(t.strip().lower() in ("true", "false") for t in tokens):
        return "boolean", None
    stripped = [t.strip() for t in tokens]
    if any(has_leading_zero(t) for t in stripped if is_numberish(t, decimal)):
        return "text", "import.leading_zero"
    if all(INTEGER_RE.fullmatch(t) for t in stripped):
        return "integer", None
    good = sum(parse_cell(t, "number", decimal) is not None for t in stripped)
    if good == len(stripped):
        return "number", None
    if good >= 0.8 * len(stripped):
        return "text", "import.mostly_numeric"
    return "text", None


def unique_names(raw, issues):
    names, seen = [], set()
    for j, name in enumerate(raw):
        name = name.strip()
        base = name or f"column{j + 1}"
        candidate, k = base, 2
        while candidate in seen:
            candidate = f"{base}_{k}"
            k += 1
        if candidate != name:
            issues.append(issue("import.column_renamed", f"Column {j + 1} is named '{candidate}'.",
                                column=candidate, original=name))
        seen.add(candidate)
        names.append(candidate)
    return names


class Body:
    """Records held by column, so that each column's tokens can be freed once converted."""

    def __init__(self, width):
        self.lines = array("l")
        self.columns = [[] for _ in range(width)]

    def add(self, line, fields):
        self.lines.append(line)
        for column, field in zip(self.columns, fields, strict=True):
            column.append(field)


def build_table(header, body, options, issues, ctx, unit_row=None):
    """body: a Body whose tokens are str or None. It is consumed."""
    width, count, lines = len(header), len(body.lines), body.lines
    check_size(count, width)
    names = unique_names(header, issues)
    missing = set(options.get("missingValues", DEFAULT_MISSING))
    decimal = options.get("decimal", ".")
    forced = {c["index"]: c["type"] for c in options.get("columnTypes", [])}
    if any(not 0 <= i < width for i in forced):
        raise WorkerError("request.invalid_params", "A column type refers to a column that does not exist.")
    columns, suggested = [], []
    for j, name in enumerate(names):
        ctx.progress("types", j, width)
        raw, body.columns[j] = body.columns[j], None
        present = [t is not None and t.strip() not in missing for t in raw]
        tokens = [t for t, p in zip(raw, present) if p]
        kind, note = infer_type(tokens, decimal)
        if j in forced:
            kind, note = forced[j], None
        if note == "import.leading_zero":
            issues.append(issue(note, f"'{name}' has leading zeros and is kept as text.", column=name))
        elif note == "import.mostly_numeric":
            bad = [lines[i] for i, t in enumerate(raw)
                   if present[i] and parse_cell(t, "number", decimal) is None]
            issues.append(issue(note, f"'{name}' is mostly numeric; {len(bad)} values are not numbers.",
                                "ambiguity", column=name, option="columnTypes", count=len(bad),
                                lines=bad[:MAX_ISSUE_ROWS]))
        values, texts, bad = [], [], []
        for i, token in enumerate(raw):
            ctx.tick("convert", i, len(raw), 4096)
            cell = parse_cell(token, kind, decimal) if present[i] else (None, None)
            if cell is None:
                bad.append(lines[i])
                cell = (None, None)
            values.append(cell[0])
            texts.append(cell[1])
        if bad:
            if options.get("badValues", "error") != "missing":
                raise WorkerError("import.bad_values", f"'{name}' has {len(bad)} values that are not {kind}.",
                                  {"column": name, "count": len(bad), "lines": bad[:MAX_ISSUE_ROWS]})
            issues.append(issue("import.values_set_missing",
                                f"'{name}': {len(bad)} values that are not {kind} were read as missing.",
                                column=name, count=len(bad), lines=bad[:MAX_ISSUE_ROWS]))
        if kind != "text":
            found = sorted({t.strip() for t in tokens} & SENTINELS)
            if found:
                issues.append(issue("import.possible_missing_token",
                                    f"'{name}' contains values that often mean missing.",
                                    "ambiguity", column=name, option="missingValues", tokens=found))
        else:
            found = sorted({t.strip() for t in tokens} & SENTINELS)
            if found:
                issues.append(issue("import.possible_missing_token",
                                    f"'{name}' contains values that often mean missing.",
                                    column=name, option="missingValues", tokens=found))
        column = Column(name, kind, values, texts)
        unit = unit_row[j].strip().strip("()[]") if unit_row is not None and j < len(unit_row) else ""
        if unit:
            column.unit = unit
        else:
            match = re.search(r"[\[(]\s*([^\[\]()]{1,40}?)\s*[\])]\s*$", name)
            if match:
                suggested.append({"column": name, "unit": match.group(1)})
        columns.append(column)
    return Table(columns, list(range(1, count + 1))), suggested


def regular_rows(records_iter, header, options, issues, ctx):
    """Apply the bad-row rule; returns (header fields, units fields, Body)."""
    names = units = body = None
    bad, blank, width, cells = [], 0, None, 0
    for number, fields in records_iter:
        if not fields:
            blank += 1
            continue
        if width is None:
            width = len(fields)
            if width > MAX_COLUMNS:
                raise WorkerError("limit.table", "Too many columns.", {"maxColumns": MAX_COLUMNS})
            body = Body(width)
            if header:
                names = fields
                continue
        if options.get("unitsRow") and units is None:
            units = fields
            continue
        if len(fields) != width:
            bad.append({"line": number, "fields": len(fields)})
            continue
        body.add(number, fields)
        cells += width
        if len(body.lines) > MAX_ROWS or cells > MAX_CELLS:
            check_size(len(body.lines), width)
    if width is None:
        raise WorkerError("import.empty", "The file contains no data.")
    if bad:
        details = {"expectedFields": width, "count": len(bad), "rows": bad[:MAX_ISSUE_ROWS]}
        if options.get("badRows", "error") != "exclude":
            raise WorkerError("import.bad_rows", f"{len(bad)} rows do not have {width} fields.", details)
        issues.append(issue("import.rows_excluded", f"{len(bad)} rows with a wrong field count were excluded.",
                            **details))
    if blank:
        issues.append(issue("import.blank_lines", f"{blank} blank lines contain no record.", "info",
                            count=blank))
    if names is None:
        names = [f"column{j + 1}" for j in range(width)]
    if units is not None and len(units) != width:
        raise WorkerError("import.bad_rows", "The units row has a wrong field count.")
    return names, units, body


def read_delimited(data, given, ctx):
    options, issues = dict(given), []
    if "encoding" not in options:
        options["encoding"], note = detect_encoding(data)
        if note:
            issues.append(note)
    text = decode(data, options["encoding"])
    if "skipLines" not in options and "commentPrefix" not in options:
        count, prefix = leading_comments(text)
        if count:
            options["commentPrefix"] = prefix
            issues.append(issue("import.comments", f"{count} leading lines start with '{prefix}'.", "info",
                                option="commentPrefix"))
    if "delimiter" not in options:
        options["delimiter"], note = detect_delimiter(text, options, ctx)
        if note:
            issues.append(note)
    options.setdefault("quote", '"')
    sample = [f for _, f in records(text, options, ctx, SAMPLE_LINES) if f]
    missing = set(options.get("missingValues", DEFAULT_MISSING))
    if "decimal" not in options:
        options["decimal"], note = detect_decimal(sample, options["delimiter"], missing)
        if note:
            issues.append(note)
        if options["delimiter"] == "," and options["quote"] and any(
                re.fullmatch(r"\s*[+-]?[0-9]+,[0-9]+\s*", t) for row in sample for t in row):
            issues.append(issue("import.quoted_comma", "Quoted values contain commas between digits.",
                                "ambiguity", option="decimal", candidates=[".", ","]))
    header, units, note = detect_header(sample, options["decimal"], missing)
    if "header" not in options:
        options["header"] = header
        if note and note["option"] == "header":
            issues.append(note)
    if "unitsRow" not in options:
        options["unitsRow"] = units and options["header"]
        if options["unitsRow"]:
            issues.append(note)
    if not options["header"] and options["delimiter"] == "," and sample and all(
            len(f) == 2 and all(t.strip().isdigit() for t in f) for f in sample):
        issues.append(issue("import.decimal_or_delimiter",
                            "These may be two integer columns or one column with decimal commas.",
                            "ambiguity", option="delimiter", candidates=[",", ";"]))
    names, unit_row, body = regular_rows(records(text, options, ctx), options["header"], options, issues, ctx)
    del text
    table, suggested = build_table(names, body, options, issues, ctx, unit_row)
    options.setdefault("missingValues", DEFAULT_MISSING)
    return table, options, issues, {"suggestedUnits": suggested}


def _reject_constant(name):
    return {"NaN": None, "Infinity": "inf", "-Infinity": "-inf"}[name]


def read_json(data, given, ctx):
    """An array of flat objects, or an object of equally long arrays."""
    options = {**given, "encoding": given.get("encoding") or detect_encoding(data)[0]}
    text = decode(data, options["encoding"])

    class Token(str):
        pass

    def pairs(items):
        out = dict(items)
        if len(out) != len(items):
            raise WorkerError("import.malformed", "A JSON object repeats a key.")
        return out

    try:
        doc = json.loads(text, parse_float=Token, parse_int=Token, parse_constant=_reject_constant,
                         object_pairs_hook=pairs)
    except (json.JSONDecodeError, RecursionError) as error:
        raise WorkerError("import.malformed", f"Invalid JSON: {error}.") from None
    ctx.check()

    def cell(value):
        if value is None:
            return None
        if isinstance(value, bool):
            return "true" if value else "false"
        if isinstance(value, str):
            if len(value) > MAX_CELL_CHARS:
                raise WorkerError("limit.cell", "A value is too long.")
            return str(value)
        raise WorkerError("import.unsupported", "Nested JSON values are not a table.")

    if isinstance(doc, list) and doc and all(isinstance(r, dict) for r in doc):
        names = list(dict.fromkeys(k for r in doc for k in r))
        check_size(len(doc), len(names))
        body = Body(len(names))
        for i, r in enumerate(doc, 1):
            body.add(i, [cell(r.get(n)) for n in names])
    elif isinstance(doc, dict) and doc and all(isinstance(v, list) for v in doc.values()):
        names = list(doc)
        lengths = {len(v) for v in doc.values()}
        if len(lengths) != 1:
            raise WorkerError("import.bad_rows", "The arrays have different lengths.")
        check_size(lengths.pop(), len(names))
        body = Body(len(names))
        for i, row in enumerate(zip(*doc.values(), strict=True), 1):
            body.add(i, [cell(v) for v in row])
    else:
        raise WorkerError("import.unsupported", "Expected an array of objects or an object of arrays.")
    issues = []
    table, suggested = build_table(names, body, {**options, "decimal": "."}, issues, ctx)
    options.setdefault("missingValues", DEFAULT_MISSING)
    return table, options, issues, {"suggestedUnits": suggested}


def read_table(path, data, options, ctx):
    """Returns (table, effective options, issues, extra)."""
    check_options(options)
    kind = options.get("format")
    if kind is None:
        lower = path.lower()
        if lower.endswith((".xlsx", ".xlsm")) or data.startswith(b"PK\x03\x04"):
            kind = "xlsx"
        elif lower.endswith(".json"):
            kind = "json"
        elif data.startswith((b"\xd0\xcf\x11\xe0", b"\x89HDF", b"PAR1", b"MATLAB", b"\x80\x02", b"\x80\x04",
                              b"\x93NUMPY")):
            raise WorkerError("import.unsupported", "This binary format is not supported.")
        else:
            kind = "delimited"
    options = {**options, "format": kind}
    if kind == "xlsx":
        from .xlsx import read_xlsx
        return read_xlsx(data, options, ctx)
    if kind == "json":
        return read_json(data, options, ctx)
    return read_delimited(data, options, ctx)
