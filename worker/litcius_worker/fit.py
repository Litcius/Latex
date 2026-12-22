"""Curve fitting: exponential, logarithmic, power law and user-defined models by least squares."""

import math
import re

import numpy
from scipy import stats
from scipy.optimize import least_squares

from . import analysis, symbolic, units
from .errors import WorkerError
from .expr import CONSTANTS, FUNCTIONS, PLATFORM, Expression
from .table import Column, Table, ranges

NAMED = {
    "exponential": ("a * exp(b * x)", ["a", "b"]),
    "logarithmic": ("a + b * ln(x)", ["a", "b"]),
    "power": ("a * x ** b", ["a", "b"]),
}
MAX_PARAMETERS = 20
MAX_POINTS = 200_000
NAME_RE = re.compile(r"[^\W\d]\w{0,63}")


def _invalid(message):
    return WorkerError("request.invalid_params", message)


class Model:
    def __init__(self, expression, variables, parameters):
        parsed = Expression(expression)
        symbolic.check_model(parsed.tree)
        unknown = [n for n in parsed.columns if n not in variables and n not in parameters]
        if unknown:
            raise _invalid(f"Unknown names in the model: {', '.join(unknown)}.")
        unused = [n for n in parameters if n not in parsed.columns]
        if unused:
            raise _invalid(f"Parameters not used by the model: {', '.join(unused)}.")
        self.expression, self.tree, self.parameters = expression, parsed.tree, parameters
        self.gradient = [symbolic.derivative(parsed.tree, p) for p in parameters]

    def values(self, beta, data, n):
        names = {**data, **dict(zip(self.parameters, numpy.asarray(beta, float), strict=True))}
        with numpy.errstate(all="ignore"):
            return numpy.broadcast_to(symbolic.evaluate(self.tree, names), (n,)).astype(float)

    def jacobian(self, beta, data, n):
        names = {**data, **dict(zip(self.parameters, numpy.asarray(beta, float), strict=True))}
        with numpy.errstate(all="ignore"):
            columns = [numpy.broadcast_to(symbolic.evaluate(g, names), (n,)) for g in self.gradient]
        return numpy.array(columns, dtype=float).T


def _setup(params):
    kind = params.get("model")
    x_names = params.get("x")
    x_names = [x_names] if isinstance(x_names, str) else x_names
    if kind not in (*NAMED, "custom") or not isinstance(x_names, list) or not x_names \
            or not all(isinstance(n, str) for n in x_names) or not isinstance(params.get("y"), str):
        raise _invalid("A fit needs model (exponential, logarithmic, power or custom), y and x.")
    given = params.get("parameters", [])
    if not isinstance(given, list) or len(given) > MAX_PARAMETERS or not all(
            isinstance(p, dict) and isinstance(p.get("name"), str) and set(p) <= {"name", "start", "min", "max"}
            and all(type(p[k]) in (int, float) and math.isfinite(p[k]) for k in ("start", "min", "max") if k in p)
            for p in given):
        raise _invalid("'parameters' is a list of {name, start?, min?, max?} with finite numbers.")
    if len({p["name"] for p in given}) != len(given):
        raise _invalid("A parameter is listed twice.")
    if kind == "custom":
        expression = params.get("expression")
        parameters = [p["name"] for p in given]
        if not parameters or not isinstance(expression, str):
            raise _invalid("A custom model needs 'expression' and 'parameters' with starting values.")
        if any("start" not in p for p in given):
            raise _invalid("Every parameter of a custom model needs a starting value.")
        reserved = {*CONSTANTS, *FUNCTIONS, *PLATFORM}
        if any(not NAME_RE.fullmatch(n) or n in reserved or n in x_names for n in parameters):
            raise _invalid("Parameter names must be identifiers distinct from columns, functions and constants.")
        model = Model(expression, x_names, parameters)
    else:
        if len(x_names) != 1:
            raise _invalid(f"The {kind} model has one predictor.")
        template, parameters = NAMED[kind]
        if any(p["name"] not in parameters for p in given):
            raise _invalid(f"The {kind} model has parameters {', '.join(parameters)}.")
        model = Model(template, ["x"], parameters)
    by_name = {p["name"]: p for p in given}
    return kind, x_names, model, [by_name.get(n, {}) for n in model.parameters]


def _starts(kind, specs, x, y):
    """Named models may derive missing starting values from a straight-line fit on logarithms."""
    if all("start" in s for s in specs):
        return [float(s["start"]) for s in specs], "given"
    guess = None
    if kind == "logarithmic":
        guess = numpy.polyfit(numpy.log(x), y, 1)[::-1]
    elif numpy.all(y > 0) or numpy.all(y < 0):
        sign = 1.0 if y[0] > 0 else -1.0
        slope, intercept = numpy.polyfit(numpy.log(x) if kind == "power" else x, numpy.log(sign * y), 1)
        guess = [sign * math.exp(intercept), slope]
    if guess is None or not numpy.all(numpy.isfinite(guess)):
        raise WorkerError("fit.no_start", "No starting values can be derived from these data; give 'start'.")
    values = [float(s.get("start", g)) for s, g in zip(specs, guess, strict=True)]
    return values, "derived from a linear fit on transformed values"


def _solve(model, data, y, root_w, start, low, high, limit, ctx):
    n = len(y)

    def residuals(beta):
        ctx.check()
        out = root_w * (model.values(beta, data, n) - y)
        return numpy.where(numpy.isfinite(out), out, 1e100)

    def jacobian(beta):
        ctx.check()
        out = root_w[:, None] * model.jacobian(beta, data, n)
        return numpy.where(numpy.isfinite(out), out, 0.0)

    bounded = numpy.any(numpy.isfinite(low)) or numpy.any(numpy.isfinite(high))
    attempts = []
    for method in (["trf"] if bounded else ["lm", "trf"]):
        ctx.progress(f"fit ({method})")
        options = {"jac": jacobian, "method": method, "x_scale": "jac", "ftol": 1e-15, "xtol": 1e-15,
                   "gtol": 1e-15, "max_nfev": limit}
        if method == "trf":
            options["bounds"] = (low, high)
        with numpy.errstate(all="ignore"):
            try:
                solution = least_squares(residuals, start, **options)
            except (ValueError, numpy.linalg.LinAlgError):
                continue
        attempts.append((solution.status <= 0, float(solution.cost), len(attempts), method, solution))
        if solution.status > 0 and _offset(jacobian(solution.x), residuals(solution.x)) < 1e-6:
            break
    if not attempts:
        raise WorkerError("fit.failed", "The solver could not proceed from these starting values.")
    _, _, _, method, solution = min(attempts)
    return method, solution, residuals(solution.x), jacobian(solution.x)


def _offset(jacobian, residual):
    """Share of the residual that still lies in the model's tangent plane; 0 at a stationary point."""
    norm = numpy.linalg.norm(residual)
    scale = numpy.linalg.norm(jacobian, axis=0)
    if norm == 0:
        return 0.0
    u, s, _ = numpy.linalg.svd(jacobian / numpy.where(scale == 0, 1, scale), full_matrices=False)
    return float(numpy.linalg.norm(u[:, s > s.max(initial=0) * 1e-12].T @ residual) / norm)


def fit(table, params, ctx):
    """Returns (result, residual table, predict(data, n) -> (values, gradient))."""
    kind, x_names, model, specs = _setup(params)
    y_name = params["y"]
    level = analysis._number_param(params, "confidence", 0.95, 0.5, 0.9999)
    policy = params.get("missing", "error")
    limit = int(analysis._number_param(params, "maxEvaluations", 2000, 1, 100_000))
    if policy not in ("error", "exclude") or y_name in x_names:
        raise _invalid("'missing' is 'error' or 'exclude', and y cannot also be a predictor.")
    y_column = table.column(y_name)
    x_columns = [table.column(n) for n in x_names]
    _, w_all, weighting = analysis._weights(table, params.get("weights"), y_column)
    series = [analysis._column_values(c)[0] for c in [y_column, *x_columns]]
    if w_all is not None:
        series.append(w_all)
    complete = [i for i in range(table.rows) if all(s[i] is not None for s in series)]
    excluded = [table.row_ids[i] for i in range(table.rows) if any(s[i] is None for s in series)]
    if excluded and policy == "error":
        raise WorkerError("analysis.missing_values",
                          "Some rows have missing or non-finite values; set missing to 'exclude'.",
                          {"count": len(excluded), "rows": ranges(excluded)[:100]})
    n, p = len(complete), len(model.parameters)
    if n > MAX_POINTS:
        raise WorkerError("limit.analysis", "Too many points for a curve fit.", {"maxPoints": MAX_POINTS})
    if n <= p:
        raise WorkerError("analysis.too_few_points", f"{p} parameters need more than {p} rows; there are {n}.",
                          {"n": n, "parameters": p})
    y = numpy.array([float(series[0][i]) for i in complete])
    xs = [numpy.array([float(series[k + 1][i]) for i in complete]) for k in range(len(x_names))]
    w = numpy.array([float(w_all[i]) for i in complete]) if w_all is not None else numpy.ones(n)
    if kind in ("logarithmic", "power") and numpy.any(xs[0] <= 0):
        raise WorkerError("fit.domain", f"The {kind} model needs positive predictor values.",
                          {"rows": ranges(table.row_ids[i] for i, v in zip(complete, xs[0], strict=True)
                                          if v <= 0)[:100]})
    data = dict(zip(x_names if kind == "custom" else ["x"], xs, strict=True))

    start, source = _starts(kind, specs, xs[0], y)
    low = numpy.array([s.get("min", -numpy.inf) for s in specs], float)
    high = numpy.array([s.get("max", numpy.inf) for s in specs], float)
    if numpy.any(low >= high) or numpy.any(start < low) or numpy.any(start > high):
        raise _invalid("Bounds need min < max and a starting value between them.")
    if not numpy.all(numpy.isfinite(model.values(start, data, n))):
        raise WorkerError("fit.invalid_start", "The model is not finite for every row at the starting values.")

    root_w = numpy.sqrt(w)
    method, solution, r, jac = _solve(model, data, y, root_w, numpy.array(start), low, high, limit, ctx)
    beta = solution.x
    fitted = model.values(beta, data, n)
    state = {"solver": f"SciPy least_squares ({method}), analytic derivatives", "status": int(solution.status),
             "message": solution.message, "functionEvaluations": int(solution.nfev),
             "maxEvaluations": limit, "startingValues": start, "startingValuesSource": source,
             "lastValues": [float(v) for v in beta]}

    def not_converged(reason):
        return WorkerError("fit.not_converged", f"The fit did not converge: {reason}. No result is given.",
                           {"convergence": state})

    if not numpy.all(numpy.isfinite(fitted)) or not numpy.all(numpy.isfinite(jac)):
        raise not_converged("the model is not finite at the last values")
    if solution.status <= 0:
        raise not_converged("the evaluation limit was reached")
    active = [bool(math.isclose(b, lo, rel_tol=1e-10, abs_tol=1e-12) or math.isclose(b, hi, rel_tol=1e-10,
                                                                                     abs_tol=1e-12))
              for b, lo, hi in zip(beta, low, high, strict=True)]
    residual = y - fitted
    rss = float(numpy.sum(w * residual**2))
    exact = rss <= 1e-20 * float(numpy.sum(w * y**2))
    free = [k for k in range(p) if not active[k]]
    offset = 0.0 if exact or not free else _offset(jac[:, free], r)
    state["relativeOffset"] = offset
    state["optimality"] = float(solution.optimality)
    if offset > 1e-3:
        raise not_converged("the solver stopped away from a minimum")

    scale = numpy.linalg.norm(jac, axis=0)
    if numpy.any(scale == 0):
        name = model.parameters[int(numpy.argmin(scale))]
        raise WorkerError("fit.unidentifiable", f"The data do not determine parameter '{name}'.",
                          {"convergence": state})
    _, singular, vt = numpy.linalg.svd(jac / scale, full_matrices=False)
    if singular.min() <= singular.max() * 1e-12:
        raise WorkerError("fit.unidentifiable", "The data do not determine all parameters separately.",
                          {"convergence": state})
    inverse = (vt.T / singular**2) @ vt / numpy.outer(scale, scale)
    dof = n - p
    residual_variance = rss / dof
    absolute = weighting.get("sigma") == "absolute"
    covariance = inverse * (1.0 if absolute else residual_variance)
    reference = stats.norm if absolute else stats.t(dof)
    quantile = float(reference.ppf(0.5 + level / 2))
    errors = numpy.sqrt(numpy.diag(covariance))

    warnings = []

    def warn(code, message):
        warnings.append({"code": code, "message": message})

    if any(active):
        names = ", ".join(n for n, a in zip(model.parameters, active, strict=True) if a)
        warn("fit.at_bound", f"{names} ended on a bound; the covariance and intervals are not valid for it.")
    condition = float(singular.max() / singular.min())
    if condition > 1e8:
        warn("analysis.ill_conditioned", "Parameters are strongly correlated; their values are poorly determined.")
    if excluded:
        warn("analysis.rows_excluded", f"{len(excluded)} rows with missing or non-finite values were excluded.")
    if dof < 3:
        warn("analysis.few_degrees_of_freedom", f"Only {dof} residual degrees of freedom.")

    coefficients = []
    for k, name in enumerate(model.parameters):
        entry = {"term": name, "estimate": float(beta[k]), "standardError": float(errors[k]),
                 "lower": float(beta[k] - quantile * errors[k]), "upper": float(beta[k] + quantile * errors[k]),
                 "atBound": active[k]}
        unit = _unit(kind, name, y_column.unit, x_columns[0].unit)
        if unit is not None:
            entry["unit"] = unit
        coefficients.append(entry)
    with numpy.errstate(all="ignore"):
        correlation = covariance / numpy.outer(errors, errors) if numpy.all(errors > 0) else None
    total = float(numpy.sum(w * (y - numpy.average(y, weights=w)) ** 2))
    result = {
        "model": kind, "expression": model.expression, "y": y_name, "x": x_names, "n": n, "parameters": p,
        "degreesOfFreedom": dof, "excludedRows": ranges(excluded), "weights": weighting,
        "coefficients": coefficients, "covariance": covariance.tolist(),
        "confidence": {"level": level, "method": ("normal quantile (known sigma)" if absolute else
                                                  f"Student t with {dof} degrees of freedom")
                       + "; linear approximation at the solution"},
        "residualSumOfSquares": rss, "residualStandardDeviation": math.sqrt(residual_variance),
        "conditionNumber": condition, "convergence": {**state, "converged": True},
        "assumptions": ["The model form is adequate and predictors are known exactly.",
                        "Errors are independent with zero mean and follow the stated weights.",
                        "Intervals use a linear approximation and can be poor for strongly nonlinear models.",
                        "Only a local minimum is found; other starting values may give another one."],
        "warnings": warnings,
    }
    if correlation is not None:
        result["correlation"] = correlation.tolist()
    if total > 0:
        result["rSquared"] = 1 - rss / total
        result["rSquaredDefinition"] = ("1 - RSS/TSS about the (weighted) mean; descriptive only for a nonlinear "
                                        "model")
    if weighting["kind"] == "sigma":
        result["chiSquared"], result["reducedChiSquared"] = rss, residual_variance

    columns = [c.take(complete) for c in x_columns] + [y_column.take(complete)]
    for c in columns:
        c.uncertainty = None
    for name, values in (("fitted", fitted), ("residual", residual)):
        label = name if name not in [c.name for c in columns] else f"model_{name}"
        columns.append(Column.computed(label, "number", [float(v) for v in values], unit=y_column.unit))

    def predict(new_data, count):
        renamed = new_data if kind == "custom" else {"x": next(iter(new_data.values()))}
        return model.values(beta, renamed, count), model.jacobian(beta, renamed, count)

    return result, Table(columns, [table.row_ids[i] for i in complete]), predict


def _unit(kind, name, y_unit, x_unit):
    """Only where the model fixes it."""
    if kind == "exponential":
        return y_unit if name == "a" else units.ratio("1", x_unit)
    if kind == "logarithmic":
        return y_unit
    return None
