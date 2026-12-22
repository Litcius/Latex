"""Protocol value documents (Artifact Specification section 5)."""

import json
import math
import re

from .errors import WorkerError

NAME_RE = re.compile(r"(?!end)[A-Za-z]{1,64}")


def decimal_string(value, digits=None):
    if isinstance(value, int):
        if digits is None:
            return str(value)
        value = float(value)
    if not math.isfinite(value):
        raise WorkerError("values.non_finite", "A non-finite number cannot be written as a value.")
    if digits is None:
        return repr(value)
    if type(digits) is not int or not 1 <= digits <= 17:
        raise WorkerError("request.invalid_params", "Significant digits must be 1 to 17.")
    text = format(value, f"#.{digits}g")
    mantissa, e, exponent = text.partition("e")
    return mantissa.rstrip(".") + e + exponent


def build(quantities, requests):
    """A value set from requests [{quantity, name, digits?, uncertaintyDigits?, description?}]."""
    if not isinstance(requests, list) or not requests or len(requests) > 10_000:
        raise WorkerError("request.invalid_params", "'values' must be a non-empty list.")
    by_key = {q["key"]: q for q in quantities}
    values, macros = [], set()
    for request in requests:
        if not isinstance(request, dict) or request.get("quantity") not in by_key:
            raise WorkerError("values.unknown_quantity", "Unknown quantity.",
                              {"available": sorted(by_key)})
        name = request.get("name")
        if not isinstance(name, str) or not NAME_RE.fullmatch(name):
            raise WorkerError("values.name", "A macro name is 1 to 64 ASCII letters not starting with 'end'.")
        source = by_key[request["quantity"]]
        entry = {"name": name, "value": decimal_string(source["value"], request.get("digits"))}
        suffixes = [""]
        if "unit" in source:
            entry["unit"] = source["unit"]
            suffixes.append("Unit")
        if "uncertainty" in source:
            entry["uncertainty"] = decimal_string(abs(source["uncertainty"]), request.get("uncertaintyDigits"))
            suffixes.append("Uncertainty")
        if "sampleCount" in source:
            entry["sampleCount"] = source["sampleCount"]
            suffixes.append("Count")
        if "description" in request:
            if not isinstance(request["description"], str):
                raise WorkerError("request.invalid_params", "'description' must be text.")
            entry["description"] = request["description"]
        for suffix in suffixes:
            if name + suffix in macros:
                raise WorkerError("values.duplicate_macro", f"Two values define \\{name + suffix}.")
            macros.add(name + suffix)
        values.append(entry)
    return {"schemaVersion": "1.0", "values": values}


def canonical_json(document):
    return (json.dumps(document, sort_keys=True, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode()
