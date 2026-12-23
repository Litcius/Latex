"""Descriptive statistics, correlation and least squares regression.

Sums, moments and normal equations are computed in 60-digit decimal arithmetic from the data as
written, so ill-conditioned problems keep their digits and results do not depend on a BLAS.
SciPy supplies only the reference distributions.
"""

import math
from decimal import Decimal, localcontext
from itertools import islice, repeat

import numpy
from scipy import stats

from . import texts, units
from .errors import WorkerError
from .pipeline import mean, quantile, sum_squares
from .table import DEC, Column, Table, ranges

MAX_PARAMETERS = 50
MAX_DESIGN_COST = 30_000_000


def _total(terms, ctx):
    """The sum of decimals under DEC, stopping if the request is cancelled."""
    total = Decimal(0)
    terms = iter(terms)
    with localcontext(DEC):
        while chunk := list(islice(terms, 65_536)):
            ctx.check()
            total = sum(chunk, total)
    return total


def _product(u, v):
    """u[i] * v[i] under DEC, one at a time."""
    return map(DEC.multiply, u, v)


def _f(value):
    return None if value is None else float(value)


def _number_param(params, key, default, low, high):
    value = params.get(key, default)
    if type(value) not in (int, float) or not low <= value <= high:
        raise WorkerError("request.invalid_params", f"'{key}' must be a number between {low} and {high}.")
    return value


def _column_values(column):
    """(decimals with None, missing count, non-finite count)."""
    column.require_numeric()
    out, missing, infinite = [], 0, 0
    create = DEC.create_decimal
    for i, (value, text) in enumerate(zip(column.values, column.texts, strict=True)):
        # The common case of Column.decimal, inlined: a finite number with its source text.
        if type(value) is float and text is not None and text[-1:].isdigit():
            out.append(create(text))
            continue
        d = column.decimal(i)
        if value is None:
            missing += 1
        elif d is None:
            infinite += 1
        out.append(d)
    return out, missing, infinite


def describe(table, params, ctx):
    names = params.get("columns") or [c.name for c in table.columns if c.type in ("number", "integer")]
    ddof = params.get("ddof", 1)
    if ddof not in (0, 1) or isinstance(ddof, bool):
        raise WorkerError("request.invalid_params", "'ddof' must be 0 or 1.")
    level = _number_param(params, "confidence", 0.95, 0.5, 0.9999)
    probabilities = params.get("quantiles", [0.25, 0.5, 0.75])
    if not isinstance(probabilities, list) or len(probabilities) > 100 or not all(
            type(q) in (int, float) and 0 <= q <= 1 for q in probabilities):
        raise WorkerError("request.invalid_params", "'quantiles' must be numbers between 0 and 1.")
    if not names:
        raise WorkerError("analysis.no_data", "There is no numeric column to describe.")
    out = []
    for k, name in enumerate(names):
        ctx.progress("describe", k, len(names))
        column = table.column(name)
        values, missing, infinite = _column_values(column)
        present = sorted(v for v in values if v is not None)
        n = len(present)
        center = mean(present) if n else None
        squares = sum_squares(present, center) if n > min(ddof, 1) else None
        entry = {"column": name, "n": n, "missing": missing, "nonFiniteExcluded": infinite, "ddof": ddof,
                 "warnings": [], "warningCodes": []}
        if column.unit is not None:
            entry["unit"] = column.unit
        if n:
            entry.update(mean=_f(center), median=_f(quantile(present, "0.5")), min=_f(present[0]),
                         max=_f(present[-1]),
                         quantiles=[{"probability": q, "value": _f(quantile(present, str(q)))}
                                    for q in probabilities])
        else:
            _note(entry, "describe.no_finite_values")
        if n > ddof:
            spread = DEC.divide(squares, n - ddof)
            entry["variance"] = _f(spread)
            entry["std"] = _f(DEC.sqrt(spread))
        if n > 1:
            sem = DEC.sqrt(DEC.divide(DEC.divide(squares, n - 1), n))
            entry["standardError"] = _f(sem)
            half = stats.t.ppf(0.5 + level / 2, n - 1) * float(sem)
            entry["meanConfidenceInterval"] = {
                "level": level, "lower": float(center) - half, "upper": float(center) + half,
                **texts.coded("method", "interval.student_t_sample")}
        else:
            _note(entry, "describe.too_few_values")
        out.append(entry)
    assumptions, codes = texts.listed("assume.mean_interval")
    return {"columns": out, **texts.coded("quantileMethod", "quantile.type7"),
            "assumptions": assumptions, "assumptionCodes": codes}


def _note(entry, code):
    entry["warnings"].append(texts.render(code))
    entry["warningCodes"].append(code)


def correlation(table, params, ctx):
    names = params.get("columns") or []
    method = params.get("method", "pearson")
    if method not in ("pearson", "spearman") or not 2 <= len(names) <= 50 or len(set(names)) != len(names):
        raise WorkerError("request.invalid_params", "Give 2 to 50 distinct columns and method pearson or spearman.")
    data = [_column_values(table.column(n))[0] for n in names]
    keep = [i for i in range(table.rows) if all(col[i] is not None for col in data)]
    excluded = [table.row_ids[i] for i in range(table.rows) if any(col[i] is None for col in data)]
    if len(keep) < 3:
        raise WorkerError("analysis.too_few_points", "Correlation needs at least three complete rows.")
    columns = [[col[i] for i in keep] for col in data]
    if method == "spearman":
        columns = [[Decimal(float(r)) for r in stats.rankdata([float(v) for v in col])] for col in columns]
    centered = []
    for name, col in zip(names, columns):
        ctx.check()
        center = mean(col)
        diff = [DEC.subtract(v, center) for v in col]
        if not any(diff):
            raise WorkerError("analysis.zero_variance", f"'{name}' is constant; correlation is undefined.")
        centered.append(diff)

    def dot(a, b):
        return _total(_product(a, b), ctx)

    norms = [DEC.sqrt(dot(c, c)) for c in centered]
    matrix = []
    for i, a in enumerate(centered):
        ctx.progress("correlate", i, len(centered))
        matrix.append([_f(DEC.divide(dot(a, b), DEC.multiply(norms[i], norms[j])))
                       for j, b in enumerate(centered)])
    assumptions, codes = texts.listed("assume.correlation_kinds", "assume.correlation_not_causation")
    return {"method": method, "columns": names, "matrix": matrix, "n": len(keep),
            "excludedRows": ranges(excluded), "missingHandling": "listwise",
            "assumptions": assumptions, "assumptionCodes": codes}


def _cholesky(a):
    p = len(a)
    low = [[Decimal(0)] * p for _ in range(p)]
    for j in range(p):
        pivot = a[j][j]
        for k in range(j):
            pivot = DEC.subtract(pivot, DEC.multiply(low[j][k], low[j][k]))
        # A column that the earlier ones explain to 24 digits is a linear combination of them.
        if a[j][j] == 0 or DEC.divide(pivot, a[j][j]) < Decimal("1e-24"):
            return None, j
        low[j][j] = DEC.sqrt(pivot)
        for i in range(j + 1, p):
            value = a[i][j]
            for k in range(j):
                value = DEC.subtract(value, DEC.multiply(low[i][k], low[j][k]))
            low[i][j] = DEC.divide(value, low[j][j])
    return low, None


def _inverse(low):
    p = len(low)
    inv = [[Decimal(0)] * p for _ in range(p)]
    for j in range(p):
        inv[j][j] = DEC.divide(1, low[j][j])
        for i in range(j + 1, p):
            value = Decimal(0)
            for k in range(j, i):
                value = DEC.subtract(value, DEC.multiply(low[i][k], inv[k][j]))
            inv[i][j] = DEC.divide(value, low[i][i])
    out = [[Decimal(0)] * p for _ in range(p)]
    for i in range(p):
        for j in range(i + 1):
            value = Decimal(0)
            for k in range(i, p):
                value = DEC.add(value, DEC.multiply(inv[k][i], inv[k][j]))
            out[i][j] = out[j][i] = value
    return out


def _weights(table, spec, y_column):
    """(column name or None, per-row decimal weights or None, description)."""
    if spec is None:
        return None, None, {"kind": "none"}
    if not isinstance(spec, dict) or set(spec) - {"kind", "column", "constant", "sigma", "fromUncertainty"}:
        raise WorkerError("request.invalid_params", "Invalid 'weights'.")
    kind = spec.get("kind")
    if kind not in ("sigma", "weight"):
        raise WorkerError("request.invalid_params", "weights.kind must be 'sigma' or 'weight'.")
    if kind == "sigma" and spec.get("sigma") not in ("absolute", "relative"):
        raise WorkerError("request.invalid_params", "Say whether the sigma values are 'absolute' or 'relative'.")
    if kind == "weight" and "sigma" in spec:
        raise WorkerError("request.invalid_params", "'sigma' applies to kind 'sigma' only.")
    column_name, constant = spec.get("column"), spec.get("constant")
    if spec.get("fromUncertainty"):
        uncertainty = y_column.uncertainty
        if kind != "sigma" or not uncertainty or column_name is not None or constant is not None:
            raise WorkerError("request.invalid_params", "fromUncertainty needs kind 'sigma' and a response "
                                                        "column with an uncertainty.")
        column_name, constant = uncertainty.get("column"), uncertainty.get("constant")
    if (column_name is None) == (constant is None):
        raise WorkerError("request.invalid_params", "Give exactly one of weights.column and weights.constant.")
    if column_name is not None:
        column = table.column(column_name)
        raw = _column_values(column)[0]
        if kind == "sigma" and column.unit is not None and y_column.unit is not None and column.unit != y_column.unit:
            raise WorkerError("unit.mismatch", "The sigma column and the response have different units.")
    else:
        try:
            value = Decimal(str(constant))
        except ArithmeticError:
            raise WorkerError("request.invalid_params", "weights.constant must be a number.") from None
        if not value.is_finite():
            raise WorkerError("request.invalid_params", "weights.constant must be finite.")
        raw = [value] * table.rows
    bad = [table.row_ids[i] for i, v in enumerate(raw) if v is not None and v <= 0]
    if bad:
        raise WorkerError("analysis.invalid_weights", "Weights and sigma values must be positive.",
                          {"rows": ranges(bad)[:100]})
    if kind == "sigma":
        out = [None if v is None else DEC.divide(1, DEC.multiply(v, v)) for v in raw]
    else:
        out = raw
    description = {"kind": kind}
    if column_name is not None:
        description["column"] = column_name
    else:
        description["constant"] = str(constant)
    if kind == "sigma":
        description["sigma"] = spec["sigma"]
    meaning = f"weights.sigma_{spec['sigma']}" if kind == "sigma" else "weights.relative_weight"
    description.update(texts.coded("meaning", meaning))
    return column_name, out, description


def regression(table, params, ctx):
    kind = params.get("model")
    y_name, x_names = params.get("y"), params.get("x")
    if isinstance(x_names, str):
        x_names = [x_names]
    intercept = params.get("intercept", True)
    level = _number_param(params, "confidence", 0.95, 0.5, 0.9999)
    policy = params.get("missing", "error")
    if kind not in ("linear", "multiple", "polynomial") or not isinstance(intercept, bool) \
            or policy not in ("error", "exclude") or not isinstance(y_name, str) \
            or not isinstance(x_names, list) or not x_names or not all(isinstance(x, str) for x in x_names):
        raise WorkerError("request.invalid_params", "Regression needs model, y, x and valid options.")
    if (kind != "multiple" and len(x_names) != 1) or len(set(x_names)) != len(x_names) or y_name in x_names:
        raise WorkerError("request.invalid_params", "The predictor list does not fit the model.")
    degree = 1
    if kind == "polynomial":
        degree = params.get("degree")
        if type(degree) is not int or not 1 <= degree <= 20:
            raise WorkerError("request.invalid_params", "'degree' must be an integer from 1 to 20.")

    y_column = table.column(y_name)
    y_all = _column_values(y_column)[0]
    x_columns = [table.column(n) for n in x_names]
    x_all = [_column_values(c)[0] for c in x_columns]
    weight_column, w_all, weighting = _weights(table, params.get("weights"), y_column)
    series = [y_all, *x_all] + ([w_all] if w_all is not None else [])
    complete = [i for i in range(table.rows) if all(s[i] is not None for s in series)]
    excluded = [table.row_ids[i] for i in range(table.rows) if any(s[i] is None for s in series)]
    if excluded and policy == "error":
        raise WorkerError("analysis.missing_values",
                          "Some rows have missing or non-finite values; set missing to 'exclude'.",
                          {"count": len(excluded), "rows": ranges(excluded)[:100]})

    terms = [("intercept", None, 0)] if intercept else []
    if kind == "polynomial":
        terms += [(f"{x_names[0]}^{d}" if d > 1 else x_names[0], 0, d) for d in range(1, degree + 1)]
    else:
        terms += [(name, k, 1) for k, name in enumerate(x_names)]
    n, p = len(complete), len(terms)
    if p > MAX_PARAMETERS or n * p * p > MAX_DESIGN_COST:
        raise WorkerError("limit.analysis", "The regression is too large.", {"n": n, "parameters": p})
    if n <= p:
        raise WorkerError("analysis.too_few_points",
                          f"{p} parameters need more than {p} complete rows; there are {n}.",
                          {"n": n, "parameters": p})

    y = [y_all[i] for i in complete]
    w = [w_all[i] for i in complete] if w_all is not None else [Decimal(1)] * n
    design = []
    for name, k, power in terms:
        ctx.progress("design", len(design), p)
        if k is None:
            design.append([Decimal(1)] * n)
        else:
            base = [x_all[k][i] for i in complete]
            design.append(base if power == 1 else [DEC.power(v, power) for v in base])

    weighted = design if w_all is None else [[DEC.multiply(w[i], column[i]) for i in range(n)] for column in design]
    a = [[Decimal(0)] * p for _ in range(p)]
    b = [Decimal(0)] * p
    for r in range(p):
        for c in range(r + 1):
            ctx.progress("normal equations", r * (r + 1) // 2 + c, p * (p + 1) // 2)
            a[r][c] = a[c][r] = _total(_product(weighted[r], design[c]), ctx)
        b[r] = _total(_product(weighted[r], y), ctx)
    ctx.check()
    low, dependent = _cholesky(a)
    if low is None:
        raise WorkerError("analysis.rank_deficient",
                          f"'{terms[dependent][0]}' is constant or a combination of the terms before it.",
                          {"term": terms[dependent][0]})
    inverse = _inverse(low)
    beta = []
    for r in range(p):
        total = Decimal(0)
        for c in range(p):
            total = DEC.add(total, DEC.multiply(inverse[r][c], b[c]))
        beta.append(total)

    # Column by column: each row still adds its terms in the order of the coefficients.
    fitted = [Decimal(0)] * n
    for c in range(p):
        ctx.progress("residuals", c, p)
        fitted = list(map(DEC.add, fitted, map(DEC.multiply, repeat(beta[c]), design[c])))
    ctx.check()
    residuals = list(map(DEC.subtract, y, fitted))

    def weighted_squares(values):
        return _total(_product(w, map(lambda v: DEC.multiply(v, v), values)), ctx)

    rss = weighted_squares(residuals)
    weight_sum = _total(w, ctx)
    center = DEC.divide(_total(_product(w, y), ctx), weight_sum) if intercept else Decimal(0)
    tss = weighted_squares(DEC.subtract(yi, center) for yi in y)

    # Residuals at the level of the decimal rounding mean the model reproduces the data exactly.
    energy = weighted_squares(y)
    negligible = DEC.multiply(energy, Decimal("1e-50"))
    if rss <= negligible:
        rss, residuals = Decimal(0), [Decimal(0)] * n
    if tss <= negligible:
        tss = Decimal(0)

    dof = n - p
    warnings = []
    residual_variance = DEC.divide(rss, dof)
    absolute = weighting.get("sigma") == "absolute"
    scale = Decimal(1) if absolute else residual_variance
    covariance = [[DEC.multiply(scale, v) for v in row] for row in inverse]
    reference = stats.norm if absolute else stats.t(dof)
    quantile_value = float(reference.ppf(0.5 + level / 2))

    coefficients = []
    for k, (name, x_index, power) in enumerate(terms):
        se = DEC.sqrt(covariance[k][k])
        entry = {"term": name, "estimate": _f(beta[k]), "standardError": _f(se),
                 "lower": float(beta[k]) - quantile_value * float(se),
                 "upper": float(beta[k]) + quantile_value * float(se)}
        if se != 0:
            statistic = float(DEC.divide(beta[k], se))
            entry["statistic"] = statistic
            entry["pValue"] = float(2 * reference.sf(abs(statistic)))
        unit = y_column.unit if x_index is None else units.ratio(y_column.unit, x_columns[x_index].unit, power)
        if unit is not None:
            entry["unit"] = unit
        coefficients.append(entry)

    r_squared = adjusted = None
    if tss == 0:
        warnings.append(texts.warning("analysis.zero_variance_response"))
    else:
        ratio = DEC.divide(rss, tss)
        r_squared = _f(DEC.subtract(1, ratio))
        base = n - 1 if intercept else n
        adjusted = _f(DEC.subtract(1, DEC.divide(DEC.multiply(ratio, base), dof)))
    if rss == 0:
        warnings.append(texts.warning("analysis.exact_fit"))

    del weighted, series, y_all, x_all
    matrix = numpy.empty((n, p))
    for k, column in enumerate(design):
        matrix[:, k] = numpy.fromiter(map(float, column), float, n)
    matrix *= numpy.sqrt(numpy.array([float(v) for v in w]))[:, None]
    norms = numpy.linalg.norm(matrix, axis=0)
    condition = float(numpy.linalg.cond(matrix / numpy.where(norms == 0, 1, norms)))
    raw_condition = float(numpy.linalg.cond(matrix))
    if not condition < 1e8:
        warnings.append(texts.warning("analysis.ill_conditioned"))
    if dof < 3:
        warnings.append(texts.warning("analysis.few_degrees_of_freedom", degreesOfFreedom=dof))
    if excluded:
        warnings.append(texts.warning("analysis.rows_excluded", count=len(excluded)))
    if any(c.uncertainty for c in x_columns):
        warnings.append(texts.warning("analysis.predictor_uncertainty_ignored"))
    if y_column.uncertainty and weighting["kind"] == "none":
        warnings.append(texts.warning("analysis.response_uncertainty_unused"))

    result = {
        "model": kind, "y": y_name, "x": x_names, "intercept": intercept, "n": n, "parameters": p,
        "degreesOfFreedom": dof, "excludedRows": ranges(excluded), "weights": weighting,
        "coefficients": coefficients,
        "covariance": [[_f(v) for v in row] for row in covariance],
        "confidence": _confidence(level, absolute, dof),
        "residualSumOfSquares": _f(rss), "residualStandardDeviation": _f(DEC.sqrt(residual_variance)),
        **texts.coded("rSquaredDefinition", "r_squared.centred" if intercept else "r_squared.uncentred"),
        "conditionNumber": condition, "conditionNumberRaw": raw_condition,
        **texts.coded("conditionNumberMethod", "condition.scaled_columns"),
        **texts.coded("solver", "solver.cholesky_decimal"),
        **_assumptions(weighting, degree if kind == "polynomial" else None),
        "warnings": warnings,
    }
    if r_squared is not None:
        result["rSquared"], result["adjustedRSquared"] = r_squared, adjusted
    if weighting["kind"] == "sigma":
        result["chiSquared"], result["reducedChiSquared"] = _f(rss), _f(residual_variance)

    taken = [c.take(complete) for c in x_columns]
    residual_columns = taken + [
        y_column.take(complete),
        Column.computed("fitted", "number", [float(v) for v in fitted], unit=y_column.unit),
        Column.computed("residual", "number", [float(v) for v in residuals], unit=y_column.unit),
    ]
    if w_all is not None:
        residual_columns.append(Column.computed("weight", "number", [float(v) for v in w]))
        residual_columns.append(Column.computed(
            "weightedResidual", "number",
            [float(DEC.multiply(DEC.sqrt(wi), r)) for wi, r in zip(w, residuals)]))
    for column in residual_columns[:len(taken) + 1]:
        column.uncertainty = None
    if len({c.name for c in residual_columns}) != len(residual_columns):
        for column in residual_columns[len(taken) + 1:]:
            column.name = "model_" + column.name
    return result, Table(residual_columns, [table.row_ids[i] for i in complete])


def _confidence(level, absolute, dof, suffix=""):
    out = {"level": level}
    if absolute:
        out.update(texts.coded("method", "confidence.normal_known_sigma" + suffix))
    else:
        out.update(texts.coded("method", "confidence.student_t" + suffix, {"degreesOfFreedom": dof}),
                   degreesOfFreedom=dof)
    return out


def _assumptions(weighting, degree):
    codes = ["assume.linear_form", "assume.errors_independent_exact_x",
             "assume.equal_error_variance" if weighting["kind"] == "none" else "assume.error_variance_weights",
             "assume.normal_errors", "assume.p_not_importance"]
    if degree:
        codes.append("assume.no_extrapolation")
    sentences, codes = texts.listed(*codes)
    return {"assumptions": sentences, "assumptionCodes": codes}


def quantities(result):
    """Named scalar results with units, for linking numbers into manuscripts."""
    n = result["n"]
    out = [{"key": "n", "value": n, "sampleCount": n}]
    for c in result["coefficients"]:
        entry = {"key": f"coefficient:{c['term']}", "value": c["estimate"],
                 "uncertainty": c["standardError"], "sampleCount": n}
        if "unit" in c:
            entry["unit"] = c["unit"]
        out.append(entry)
    for key in ("rSquared", "adjustedRSquared", "residualStandardDeviation", "residualSumOfSquares",
                "degreesOfFreedom"):
        if key in result:
            out.append({"key": key, "value": result[key], "sampleCount": n})
    return [e for e in out if e["value"] is not None and math.isfinite(e["value"])]
