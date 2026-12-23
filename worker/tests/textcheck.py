"""Fails on an English sentence in a result that has no code beside it.

Direct calls it on every result, so the whole test suite checks the texts.
"""

from litcius_worker.texts import TEXTS, render

# field with a sentence: (field with its code, field with its values or None for the object itself)
CODED = {
    "meaning": ("meaningCode", None), "rSquaredDefinition": ("rSquaredDefinitionCode", None),
    "solver": ("solverCode", None), "conditionNumberMethod": ("conditionNumberMethodCode", None),
    "quantileMethod": ("quantileMethodCode", None), "zeroHandling": ("zeroHandlingCode", None),
    "interpretation": ("interpretationCode", None), "test_variant": ("testVariantCode", None),
    "startingValuesSource": ("startingValuesSourceCode", None),
    "estimateMeaning": ("estimateMeaningCode", "estimateMeaningParams"),
}
# Text that comes from the user or is not prose.
NOT_PROSE = {"expression", "description", "schema", "record", "preview", "rows", "configuration",
             "rowCategories", "columnCategories", "cells", "options", "original", "error", "parameters",
             "valuesDocument", "columns", "groups", "series", "unit", "where", "fonts", "files", "fits", "libraries",
             "statisticName"}


def check_texts(node, key=None):
    if isinstance(node, list):
        for item in node:
            check_texts(item, key)
        return
    if isinstance(node, str):
        assert " " not in node, f"a sentence without a code in '{key}': {node}"
        return
    if not isinstance(node, dict):
        return
    handled = set()
    for field, (code, values) in CODED.items():
        if field in node:
            assert render(node[code], node[values] if values else node) == node[field]
            handled.add(field)
    if "assumptions" in node:
        assert [render(c) for c in node["assumptionCodes"]] == node["assumptions"]
        handled.add("assumptions")
    if "warningCodes" in node:
        assert [render(c) for c in node["warningCodes"]] == node["warnings"]
        handled.add("warnings")
    if "method" in node and "methodCode" in node:
        assert render(node["methodCode"], node) == node["method"]
        handled.add("method")
    if "message" in node:
        # A warning or issue has its own code; a convergence state only a messageCode.
        assert render(node.get("messageCode") or node["code"], node) == node["message"]
        handled.add("message")
    if "value" in node and "name" in node and "code" in node:
        assert TEXTS[node["code"]] == node["name"]
        handled.add("name")
    for field, value in node.items():
        if field not in handled and field not in NOT_PROSE:
            check_texts(value, field)
    # These hold further warnings or effect sizes and are otherwise data.
    for field in ("columns", "groups", "series", "fits"):
        for item in node[field] if isinstance(node.get(field), list) else []:
            if isinstance(item, dict):
                check_texts({k: v for k, v in item.items() if k in ("warnings", "warningCodes",
                                                                    "meanConfidenceInterval")})
