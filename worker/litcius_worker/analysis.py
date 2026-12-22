"""Descriptive statistics, correlation and least squares regression.

Sums, moments and normal equations are computed in 60-digit decimal arithmetic from the data as
written, so ill-conditioned problems keep their digits and results do not depend on a BLAS.
SciPy supplies only the reference distributions.
"""

import math
from decimal import Decimal

import numpy
from scipy import stats

from . import units
from .errors import WorkerError
from .pipeline import mean, quantile, variance
from .table import DEC, Column, Table, ranges

MAX_PARAMETERS = 50
MAX_DESIGN_COST = 30_000_000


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
    for i, value in enumerate(column.values):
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
        entry = {"column": name, "n": n, "missing": missing, "nonFiniteExcluded": infinite, "ddof": ddof,
                 "warnings": []}
        if column.unit is not None:
            entry["unit"] = column.unit
        if n:
            center = mean(present)
            entry.update(mean=_f(center), median=_f(quantile(present, "0.5")), min=_f(present[0]),
                         max=_f(present[-1]),
                         quantiles=[{"probability": q, "value": _f(quantile(present, str(q)))}
                                    for q in probabilities])
        else:
            entry["warnings"].append("No finite values.")
        if n > ddof:
            entry["variance"] = _f(variance(present, ddof))
            entry["std"] = _f(DEC.sqrt(variance(present, ddof)))
        if n > 1:
            sem = DEC.sqrt(DEC.divide(variance(present, 1), n))
            entry["standardError"] = _f(sem)
            half = stats.t.ppf(0.5 + level / 2, n - 1) * float(sem)
            entry["meanConfidenceInterval"] = {
                "level": level, "lower": float(center) - half, "upper": float(center) + half,
                "method": "Student t, n-1 degrees of freedom, from the sample standard deviation (ddof 1)"}
        else:
            entry["warnings"].append("At least two values are needed for spread and intervals.")
        out.append(entry)
    return {"columns": out, "quantileMethod": "linear interpolation of order statistics (type 7)",
            "assumptions": ["The confidence interval assumes independent observations and an approximately "
                            "normal sampling distribution of the mean."]}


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
        total = Decimal(0)
        for x, y in zip(a, b):
            total = DEC.add(total, DEC.multiply(x, y))
        return total

    norms = [DEC.sqrt(dot(c, c)) for c in centered]
    matrix = []
    for i, a in enumerate(centered):
        ctx.progress("correlate", i, len(centered))
        matrix.append([_f(DEC.divide(dot(a, b), DEC.multiply(norms[i], norms[j])))
                       for j, b in enumerate(centered)])
    return {"method": method, "columns": names, "matrix": matrix, "n": len(keep),
            "excludedRows": ranges(excluded), "missingHandling": "listwise",
            "assumptions": ["Pearson measures linear association; Spearman measures monotonic association.",
                            "Correlation does not establish causation."]}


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
    description["meaning"] = {
        "weight": "relative weights; the residual variance is estimated from the data",
        "absolute": "weight = 1/sigma^2; sigma is the known standard deviation of each response, "
                    "so it alone sets the parameter uncertainties",
        "relative": "weight = 1/sigma^2; sigma is known only up to a common factor estimated from the data",
    }[spec["sigma"] if kind == "sigma" else "weight"]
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
            total = Decimal(0)
            for i, (u, v) in enumerate(zip(weighted[r], design[c])):
                ctx.tick("normal equations", i, n, 4096)
                total = DEC.add(total, DEC.multiply(u, v))
            a[r][c] = a[c][r] = total
        total = Decimal(0)
        for u, v in zip(weighted[r], y):
            total = DEC.add(total, DEC.multiply(u, v))
        b[r] = total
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

    fitted, residuals, rss = [], [], Decimal(0)
    for i in range(n):
        ctx.tick("residuals", i, n)
        value = Decimal(0)
        for c in range(p):
            value = DEC.add(value, DEC.multiply(beta[c], design[c][i]))
        residual = DEC.subtract(y[i], value)
        fitted.append(value)
        residuals.append(residual)
        rss = DEC.add(rss, DEC.multiply(w[i], DEC.multiply(residual, residual)))

    weight_sum = Decimal(0)
    for v in w:
        weight_sum = DEC.add(weight_sum, v)
    if intercept:
        total = Decimal(0)
        for wi, yi in zip(w, y):
            total = DEC.add(total, DEC.multiply(wi, yi))
        center = DEC.divide(total, weight_sum)
    else:
        center = Decimal(0)
    tss = Decimal(0)
    for wi, yi in zip(w, y):
        d = DEC.subtract(yi, center)
        tss = DEC.add(tss, DEC.multiply(wi, DEC.multiply(d, d)))

    # Residuals at the level of the decimal rounding mean the model reproduces the data exactly.
    energy = Decimal(0)
    for wi, yi in zip(w, y):
        energy = DEC.add(energy, DEC.multiply(wi, DEC.multiply(yi, yi)))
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
        warnings.append({"code": "analysis.zero_variance_response",
                         "message": "The response is constant; R squared is undefined."})
    else:
        ratio = DEC.divide(rss, tss)
        r_squared = _f(DEC.subtract(1, ratio))
        base = n - 1 if intercept else n
        adjusted = _f(DEC.subtract(1, DEC.divide(DEC.multiply(ratio, base), dof)))
    if rss == 0:
        warnings.append({"code": "analysis.exact_fit",
                         "message": "The fit is exact; estimated uncertainties are zero."})

    del weighted, series, y_all, x_all
    matrix = numpy.empty((n, p))
    for k, column in enumerate(design):
        matrix[:, k] = numpy.fromiter(map(float, column), float, n)
    matrix *= numpy.sqrt(numpy.array([float(v) for v in w]))[:, None]
    norms = numpy.linalg.norm(matrix, axis=0)
    condition = float(numpy.linalg.cond(matrix / numpy.where(norms == 0, 1, norms)))
    raw_condition = float(numpy.linalg.cond(matrix))
    if not condition < 1e8:
        warnings.append({"code": "analysis.ill_conditioned",
                         "message": "The predictors are nearly collinear; small changes in the data can change "
                                    "coefficients greatly."})
    if dof < 3:
        warnings.append({"code": "analysis.few_degrees_of_freedom",
                         "message": f"Only {dof} residual degrees of freedom."})
    if excluded:
        warnings.append({"code": "analysis.rows_excluded",
                         "message": f"{len(excluded)} rows with missing or non-finite values were excluded."})
    if any(c.uncertainty for c in x_columns):
        warnings.append({"code": "analysis.predictor_uncertainty_ignored",
                         "message": "Predictor uncertainties are not used; predictors are treated as exact."})
    if y_column.uncertainty and weighting["kind"] == "none":
        warnings.append({"code": "analysis.response_uncertainty_unused",
                         "message": "The response has an uncertainty that this unweighted fit does not use."})

    result = {
        "model": kind, "y": y_name, "x": x_names, "intercept": intercept, "n": n, "parameters": p,
        "degreesOfFreedom": dof, "excludedRows": ranges(excluded), "weights": weighting,
        "coefficients": coefficients,
        "covariance": [[_f(v) for v in row] for row in covariance],
        "confidence": {"level": level, "method": "normal quantile (known sigma)" if absolute
                       else f"Student t with {dof} degrees of freedom"},
        "residualSumOfSquares": _f(rss), "residualStandardDeviation": _f(DEC.sqrt(residual_variance)),
        "rSquaredDefinition": ("1 - RSS/TSS about the (weighted) mean" if intercept
                               else "uncentred: 1 - RSS/sum(w*y^2), because there is no intercept"),
        "conditionNumber": condition, "conditionNumberRaw": raw_condition,
        "conditionNumberMethod": "2-norm of the weighted design matrix; 'conditionNumber' after scaling each "
                                 "column to unit length",
        "solver": "normal equations, Cholesky, 60-digit decimal",
        "assumptions": _assumptions(weighting, degree if kind == "polynomial" else None),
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


def _assumptions(weighting, degree):
    out = ["The model is linear in its parameters and its form is adequate.",
           "Errors are independent with zero mean; predictors are known exactly."]
    if weighting["kind"] == "none":
        out.append("All responses have the same error variance.")
    else:
        out.append("Error variances follow the stated weights.")
    out.append("Intervals and p-values further assume normally distributed errors.")
    out.append("A p-value or interval says nothing about the practical or scientific importance of an effect.")
    if degree:
        out.append("A polynomial must not be extrapolated beyond the data.")
    return out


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
