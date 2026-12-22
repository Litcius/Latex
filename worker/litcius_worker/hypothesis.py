"""Statistical tests with sample sizes, assumptions, effect sizes and intervals."""

import math
from decimal import Decimal

import numpy
from scipy import stats
from scipy.optimize import brentq

from .analysis import _column_values, _number_param
from .errors import WorkerError
from .pipeline import mean, variance
from .table import DEC, ranges

MAX_GROUPS = 100
NOTE = ("A p-value measures how compatible the data are with the null hypothesis under the stated "
        "assumptions. It does not measure the size or importance of an effect.")


def _invalid(message):
    return WorkerError("request.invalid_params", message)


def _finite_column(table, name):
    values = _column_values(table.column(name))[0]
    return values, [table.row_ids[i] for i, v in enumerate(values) if v is None]


def samples(table, params, minimum=2, groups=None):
    """Samples from a value column split by a group column, or from several columns."""
    out, excluded = [], {}
    if "group" in params:
        values, _ = _finite_column(table, params.get("column"))
        labels = table.column(params["group"])
        split, dropped = {}, []
        for i, value in enumerate(values):
            if value is None or labels.texts[i] is None:
                dropped.append(table.row_ids[i])
            else:
                split.setdefault(labels.texts[i], []).append(value)
            if len(split) > MAX_GROUPS:
                raise WorkerError("limit.analysis", "Too many groups.", {"maxGroups": MAX_GROUPS})
        out = list(split.items())
        if dropped:
            excluded["rows"] = ranges(dropped)[:1000]
    else:
        names = params.get("columns")
        if not isinstance(names, list) or not 1 <= len(names) <= MAX_GROUPS or len(set(names)) != len(names):
            raise _invalid("Give 'column' and 'group', or a list of distinct 'columns'.")
        for name in names:
            values, dropped = _finite_column(table, name)
            out.append((name, [v for v in values if v is not None]))
            if dropped:
                excluded[name] = ranges(dropped)[:1000]
    if groups and len(out) != groups or len(out) < 2 and groups is None:
        raise _invalid(f"This test compares {groups or 'two or more'} samples; there are {len(out)}.")
    for name, values in out:
        if len(values) < minimum:
            raise WorkerError("analysis.too_few_points", f"Sample '{name}' has fewer than {minimum} values.")
    return out, excluded


def pairs(table, params):
    names = params.get("columns")
    if not isinstance(names, list) or len(names) != 2:
        raise _invalid("A paired test needs two 'columns'.")
    a, b = (_finite_column(table, n)[0] for n in names)
    keep = [i for i in range(table.rows) if a[i] is not None and b[i] is not None]
    dropped = [table.row_ids[i] for i in range(table.rows) if a[i] is None or b[i] is None]
    differences = [DEC.subtract(a[i], b[i]) for i in keep]
    return names, differences, {"rows": ranges(dropped)[:1000]} if dropped else {}


def _floats(values):
    return numpy.array([float(v) for v in values])


def _noncentrality(cdf, level, low, high):
    """Interval for a noncentrality parameter: cdf(parameter) is decreasing."""
    bounds = []
    for target in (0.5 + level / 2, 0.5 - level / 2):
        a, b = low, high
        for _ in range(60):
            if low == 0 and cdf(0.0) < target:
                bounds.append(0.0)
                break
            if cdf(a) >= target >= cdf(b):
                bounds.append(brentq(lambda v, t=target: cdf(v) - t, a, b, xtol=1e-10, maxiter=200))
                break
            width = max(abs(b - a), 1.0)
            a, b = (a - width if low != 0 else a), b + width
        else:
            return None
    return bounds if all(map(math.isfinite, bounds)) else None


def _effect(name, value, interval=None, method=None):
    out = {"name": name, "value": float(value)}
    if interval:
        out["lower"], out["upper"] = float(interval[0]), float(interval[1])
    if method:
        out["method"] = method
    return out


def _d_effects(t, df, factor, level, label):
    """Standardised mean difference d = t * factor, with the noncentral t interval."""
    d = t * factor
    found = _noncentrality(lambda ncp: stats.nct.cdf(t, df, ncp), level, t - 10, t + 10)
    interval = [v * factor for v in found] if found else None
    correction = math.exp(math.lgamma(df / 2) - math.lgamma((df - 1) / 2)) / math.sqrt(df / 2) if df > 1 else None
    out = [_effect(label, d, interval, "noncentral t interval")]
    if correction:
        out.append(_effect("Hedges g", d * correction,
                           [v * correction for v in interval] if interval else None,
                           "d with small-sample correction"))
    return out


def _alternative(params):
    value = params.get("alternative", "two-sided")
    if value not in ("two-sided", "less", "greater"):
        raise _invalid("'alternative' is two-sided, less or greater.")
    return value


def _p(distribution, statistic, alternative):
    if alternative == "less":
        return float(distribution.cdf(statistic))
    if alternative == "greater":
        return float(distribution.sf(statistic))
    return float(min(1.0, 2 * distribution.sf(abs(statistic))))


def _t_result(estimate, se, df, level, alternative):
    if se == 0:
        raise WorkerError("analysis.zero_variance", "The data have no spread; the statistic is undefined.")
    t = float(DEC.divide(estimate, se))
    half = float(stats.t.ppf(0.5 + level / 2, df)) * float(se)
    return t, {"statisticName": "t", "statistic": t, "degreesOfFreedom": float(df),
               "pValue": _p(stats.t(df), t, alternative), "alternative": alternative,
               "estimate": float(estimate),
               "confidenceInterval": {"level": level, "lower": float(estimate) - half,
                                      "upper": float(estimate) + half, "kind": "two-sided"}}


def t_one_sample(table, params, level):
    values, dropped = _finite_column(table, params.get("column"))
    values = [v for v in values if v is not None]
    n = len(values)
    if n < 2:
        raise WorkerError("analysis.too_few_points", "At least two values are needed.")
    mu = params.get("mu", 0)
    if type(mu) not in (int, float) or not math.isfinite(mu):
        raise _invalid("'mu' must be a number.")
    se = DEC.sqrt(DEC.divide(variance(values, 1), n))
    estimate = DEC.subtract(mean(values), Decimal(str(mu)))
    t, out = _t_result(estimate, se, n - 1, level, _alternative(params))
    out.update(n={"total": n}, estimateMeaning="mean - mu", excluded={"rows": ranges(dropped)[:1000]},
               effectSizes=_d_effects(t, n - 1, 1 / math.sqrt(n), level, "Cohen d"),
               assumptions=["Independent observations.", "The mean is approximately normally distributed."])
    return out


def t_paired(table, params, level):
    names, differences, excluded = pairs(table, params)
    n = len(differences)
    if n < 2:
        raise WorkerError("analysis.too_few_points", "At least two complete pairs are needed.")
    se = DEC.sqrt(DEC.divide(variance(differences, 1), n))
    t, out = _t_result(mean(differences), se, n - 1, level, _alternative(params))
    out.update(n={"pairs": n}, estimateMeaning=f"mean of {names[0]} - {names[1]}", excluded=excluded,
               effectSizes=_d_effects(t, n - 1, 1 / math.sqrt(n), level, "Cohen d_z"),
               assumptions=["Pairs are independent of each other.",
                            "The mean difference is approximately normally distributed."])
    return out


def t_two_sample(table, params, level):
    (first, second), excluded = samples(table, params, groups=2)
    equal = params.get("equalVariances", False)
    if not isinstance(equal, bool):
        raise _invalid("'equalVariances' must be true or false.")
    a, b = first[1], second[1]
    n1, n2 = len(a), len(b)
    v1, v2 = variance(a, 1), variance(b, 1)
    pooled = DEC.divide(DEC.add(DEC.multiply(v1, n1 - 1), DEC.multiply(v2, n2 - 1)), n1 + n2 - 2)
    if equal:
        se = DEC.sqrt(DEC.multiply(pooled, DEC.add(DEC.divide(1, n1), DEC.divide(1, n2))))
        df = n1 + n2 - 2
    else:
        s1, s2 = DEC.divide(v1, n1), DEC.divide(v2, n2)
        total = DEC.add(s1, s2)
        se = DEC.sqrt(total)
        if total == 0:
            raise WorkerError("analysis.zero_variance", "The data have no spread; the statistic is undefined.")
        df = float(total) ** 2 / (float(s1) ** 2 / (n1 - 1) + float(s2) ** 2 / (n2 - 1))
    estimate = DEC.subtract(mean(a), mean(b))
    t, out = _t_result(estimate, se, df, level, _alternative(params))
    # d is standardised by the pooled standard deviation whichever test is used.
    d = float(DEC.divide(estimate, DEC.sqrt(pooled))) if pooled else 0.0
    factor = math.sqrt(1 / n1 + 1 / n2)
    effects = _d_effects(d / factor, n1 + n2 - 2, factor, level, "Cohen d (pooled)") if pooled else []
    out.update(test_variant="Student (equal variances)" if equal else "Welch",
               n={first[0]: n1, second[0]: n2}, estimateMeaning=f"mean of {first[0]} - mean of {second[0]}",
               excluded=excluded, effectSizes=effects,
               assumptions=["Independent observations in independent samples.",
                            "Each sample mean is approximately normally distributed."]
               + (["Both populations have the same variance."] if equal else []))
    return out


def anova_oneway(table, params, level):
    groups, excluded = samples(table, params, minimum=1)
    k = len(groups)
    n = sum(len(v) for _, v in groups)
    if n <= k:
        raise WorkerError("analysis.too_few_points", "ANOVA needs more values than groups.")
    grand = mean([v for _, values in groups for v in values])
    between = within = Decimal(0)
    summary = []
    for name, values in groups:
        center = mean(values)
        d = DEC.subtract(center, grand)
        between = DEC.add(between, DEC.multiply(len(values), DEC.multiply(d, d)))
        for v in values:
            e = DEC.subtract(v, center)
            within = DEC.add(within, DEC.multiply(e, e))
        summary.append({"group": name, "n": len(values), "mean": float(center),
                        "std": float(DEC.sqrt(variance(values, 1))) if len(values) > 1 else None})
    df1, df2 = k - 1, n - k
    if within <= DEC.multiply(DEC.add(between, within), Decimal("1e-50")):
        raise WorkerError("analysis.zero_variance", "There is no spread within groups; F is undefined.")
    f = float(DEC.divide(DEC.divide(between, df1), DEC.divide(within, df2)))
    total = DEC.add(between, within)
    eta = float(DEC.divide(between, total))
    ms = DEC.divide(within, df2)
    omega = float(DEC.divide(DEC.subtract(between, DEC.multiply(df1, ms)), DEC.add(total, ms)))
    found = _noncentrality(lambda ncp: stats.ncf.cdf(f, df1, df2, ncp), level, 0, max(10.0, 4 * f * df1))
    interval = [v / (v + df1 + df2 + 1) for v in found] if found else None
    return {"statisticName": "F", "statistic": f, "degreesOfFreedom": [df1, df2],
            "pValue": float(stats.f.sf(f, df1, df2)), "n": {"total": n}, "groups": summary,
            "table": {"between": {"sumOfSquares": float(between), "degreesOfFreedom": df1,
                                  "meanSquare": float(DEC.divide(between, df1))},
                      "within": {"sumOfSquares": float(within), "degreesOfFreedom": df2, "meanSquare": float(ms)}},
            "effectSizes": [_effect("eta squared", eta, interval, "noncentral F interval"),
                            _effect("omega squared", max(omega, 0.0), method="less biased; floored at 0")],
            "excluded": excluded,
            "assumptions": ["Independent observations.", "Approximately normal errors within each group.",
                            "Equal variances in all groups."]}


def _chi_effect(statistic, df, n, level, divisor, name):
    found = _noncentrality(lambda ncp: stats.ncx2.cdf(statistic, df, ncp) if ncp > 0 else stats.chi2.cdf(statistic, df),
                           level, 0, max(10.0, 4 * statistic))
    interval = [min(1.0, math.sqrt(v / (n * divisor))) if divisor else math.sqrt(v / n) for v in found] \
        if found else None
    value = math.sqrt(statistic / (n * (divisor or 1)))
    return _effect(name, value, interval, "noncentral chi-square interval")


def chi_square_goodness(table, params, level):
    column = table.column(params.get("column"))
    observed = _column_values(column)[0]
    if any(v is None or v < 0 or v != int(v) for v in observed) or len(observed) < 2:
        raise WorkerError("analysis.invalid_counts", "Observed values must be at least two non-negative counts.")
    counts = _floats(observed)
    n = counts.sum()
    if "expected" in params:
        expected = _column_values(table.column(params["expected"]))[0]
        if any(v is None or v <= 0 for v in expected):
            raise WorkerError("analysis.invalid_counts", "Expected values must be positive.")
        expected = _floats(expected)
        expected = expected * (n / expected.sum())
    else:
        expected = numpy.full(len(counts), n / len(counts))
    if n == 0:
        raise WorkerError("analysis.invalid_counts", "All counts are zero.")
    statistic = float(numpy.sum((counts - expected) ** 2 / expected))
    df = len(counts) - 1
    return {"statisticName": "chi-square", "statistic": statistic, "degreesOfFreedom": df,
            "pValue": float(stats.chi2.sf(statistic, df)), "n": {"total": int(n)},
            "expected": expected.tolist(),
            "effectSizes": [_chi_effect(statistic, df, n, level, None, "Cohen w")],
            "excluded": {}, "smallExpected": int(numpy.sum(expected < 5)),
            "assumptions": ["Independent observations, each in one category.",
                            "Expected counts are large enough (at least about 5) for the approximation."]}


def chi_square_independence(table, params, level):
    names = params.get("columns")
    if not isinstance(names, list) or len(names) != 2:
        raise _invalid("Give the two categorical 'columns'.")
    a, b = (table.column(n) for n in names)
    keep = [i for i in range(table.rows) if a.texts[i] is not None and b.texts[i] is not None]
    dropped = [table.row_ids[i] for i in range(table.rows) if a.texts[i] is None or b.texts[i] is None]
    rows = sorted({a.texts[i] for i in keep})
    cols = sorted({b.texts[i] for i in keep})
    if not 2 <= len(rows) <= MAX_GROUPS or not 2 <= len(cols) <= MAX_GROUPS:
        raise _invalid(f"Each column needs 2 to {MAX_GROUPS} categories.")
    observed = numpy.zeros((len(rows), len(cols)))
    ri, ci = {v: k for k, v in enumerate(rows)}, {v: k for k, v in enumerate(cols)}
    for i in keep:
        observed[ri[a.texts[i]], ci[b.texts[i]]] += 1
    n = observed.sum()
    expected = numpy.outer(observed.sum(1), observed.sum(0)) / n
    statistic = float(numpy.sum((observed - expected) ** 2 / expected))
    df = (len(rows) - 1) * (len(cols) - 1)
    divisor = min(len(rows), len(cols)) - 1
    return {"statisticName": "chi-square", "statistic": statistic, "degreesOfFreedom": df,
            "pValue": float(stats.chi2.sf(statistic, df)), "n": {"total": int(n)},
            "rowCategories": rows, "columnCategories": cols, "observed": observed.tolist(),
            "expected": expected.tolist(), "smallExpected": int(numpy.sum(expected < 5)),
            "continuityCorrection": False,
            "effectSizes": [_chi_effect(statistic, df, n, level, divisor, "Cramer V")],
            "excluded": {"rows": ranges(dropped)[:1000]},
            "assumptions": ["Independent observations.",
                            "Expected counts are large enough (at least about 5) for the approximation."]}


def normality(table, params, level):
    values, dropped = _finite_column(table, params.get("column"))
    data = _floats(v for v in values if v is not None)
    method = params.get("method", "shapiro")
    if method not in ("shapiro", "dagostino"):
        raise _invalid("'method' is shapiro or dagostino.")
    minimum = 3 if method == "shapiro" else 8
    if len(data) < minimum:
        raise WorkerError("analysis.too_few_points", f"{method} needs at least {minimum} values.")
    if numpy.ptp(data) == 0:
        raise WorkerError("analysis.zero_variance", "All values are equal.")
    warnings = []
    if method == "shapiro":
        statistic, p = stats.shapiro(data)
        label = "W"
        if len(data) > 5000:
            warnings.append("Above 5000 values the Shapiro-Wilk p-value is approximate.")
    else:
        statistic, p = stats.normaltest(data)
        label = "K squared"
        if len(data) < 20:
            warnings.append("The D'Agostino-Pearson approximation is rough below 20 values.")
    return {"statisticName": label, "statistic": float(statistic), "pValue": float(p),
            "n": {"total": len(data)}, "excluded": {"rows": ranges(dropped)[:1000]},
            "effectSizes": [_effect("skewness", stats.skew(data)), _effect("excess kurtosis", stats.kurtosis(data))],
            "warnings": warnings,
            "assumptions": ["Independent observations.",
                            "A large p-value does not show that the data are normal; small samples cannot "
                            "reveal much, and very large ones reveal trivial departures."]}


def _rank_interval(r, se, level):
    if abs(r) >= 1:
        return None
    z = stats.norm.ppf(0.5 + level / 2)
    return math.tanh(math.atanh(r) - z * se), math.tanh(math.atanh(r) + z * se)


def mann_whitney(table, params, level):
    (first, second), excluded = samples(table, params, minimum=1, groups=2)
    a, b = _floats(first[1]), _floats(second[1])
    alternative = _alternative(params)
    n1, n2 = len(a), len(b)
    out = stats.mannwhitneyu(a, b, alternative=alternative, method="auto")
    ties = len(numpy.unique(numpy.concatenate([a, b]))) < n1 + n2
    exact = not ties and min(n1, n2) <= 8
    r = 2 * float(out.statistic) / (n1 * n2) - 1
    shift = numpy.median(numpy.subtract.outer(a, b)) if n1 * n2 <= 4_000_000 else None
    result = {"statisticName": "U", "statistic": float(out.statistic), "pValue": float(out.pvalue),
              "alternative": alternative, "method": "exact" if exact else
              "normal approximation with tie and continuity corrections",
              "n": {first[0]: n1, second[0]: n2},
              "effectSizes": [_effect("rank-biserial correlation", r,
                                      _rank_interval(r, math.sqrt((n1 + n2 + 1) / (3 * n1 * n2)), level),
                                      "approximate Fisher z interval")],
              "excluded": excluded,
              "assumptions": ["Independent observations in independent samples.",
                              "It compares distributions; it is a test of medians only if their shapes are equal."]}
    if shift is not None:
        result["estimate"] = float(shift)
        result["estimateMeaning"] = f"Hodges-Lehmann shift, {first[0]} - {second[0]}"
    return result


def wilcoxon(table, params, level):
    names, differences, excluded = pairs(table, params)
    d = _floats(differences)
    nonzero = d[d != 0]
    zeros = len(d) - len(nonzero)
    if len(nonzero) < 2:
        raise WorkerError("analysis.too_few_points", "At least two non-zero differences are needed.")
    alternative = _alternative(params)
    ties = len(numpy.unique(numpy.abs(nonzero))) < len(nonzero)
    if len(nonzero) <= 50 and not ties:
        chosen, described = "exact", "exact"
    elif len(nonzero) <= 13:
        chosen, described = stats.PermutationMethod(n_resamples=numpy.inf), "exact permutation (tied ranks)"
    else:
        chosen, described = "asymptotic", "normal approximation with tie correction"
    out = stats.wilcoxon(nonzero, alternative=alternative, method=chosen)
    order = stats.rankdata(numpy.abs(nonzero))
    plus, minus = order[nonzero > 0].sum(), order[nonzero < 0].sum()
    m = len(nonzero)
    r = float((plus - minus) / (plus + minus))
    se = math.sqrt((2 * m**3 + 3 * m**2 + m) / 6) / ((m**2 + m) / 2)
    return {"statisticName": "W+", "statistic": float(plus), "pValue": float(out.pvalue),
            "alternative": alternative, "method": described,
            "n": {"pairs": len(d), "zeroDifferences": zeros},
            "estimate": float(numpy.median(d)), "estimateMeaning": f"median of {names[0]} - {names[1]}",
            "effectSizes": [_effect("matched-pairs rank-biserial correlation", r, _rank_interval(r, se, level),
                                    "approximate Fisher z interval")],
            "excluded": excluded, "zeroHandling": "zero differences are removed (Wilcoxon)",
            "assumptions": ["Pairs are independent.", "Differences are symmetric about their median."]}


def kruskal_wallis(table, params, level):
    groups, excluded = samples(table, params, minimum=1)
    data = [_floats(v) for _, v in groups]
    n = sum(len(v) for v in data)
    if len(numpy.unique(numpy.concatenate(data))) < 2:
        raise WorkerError("analysis.zero_variance", "All values are equal.")
    out = stats.kruskal(*data)
    warnings = ["Some groups have fewer than 5 values; the chi-square approximation is rough."] \
        if min(map(len, data)) < 5 else []
    return {"statisticName": "H", "statistic": float(out.statistic), "degreesOfFreedom": len(data) - 1,
            "pValue": float(out.pvalue), "n": {name: len(v) for name, v in groups},
            "effectSizes": [_effect("epsilon squared", float(out.statistic) / (n - 1),
                                    method="no interval is provided")],
            "excluded": excluded, "warnings": warnings,
            "assumptions": ["Independent observations in independent samples.",
                            "It compares distributions; it is a test of medians only if their shapes are equal."]}


TESTS = {f.__name__: f for f in (t_one_sample, t_two_sample, t_paired, anova_oneway, chi_square_goodness,
                                 chi_square_independence, normality, mann_whitney, wilcoxon, kruskal_wallis)}


def run(table, params, ctx):
    name = params.get("test")
    if name not in TESTS:
        raise _invalid(f"'test' is one of {', '.join(sorted(TESTS))}.")
    level = _number_param(params, "confidence", 0.95, 0.5, 0.9999)
    ctx.progress(name)
    out = TESTS[name](table, params, level)
    ctx.check()
    out["test"] = name
    out["warnings"] = [{"code": "analysis.test_note", "message": m} for m in out.get("warnings", [])]
    if out.get("smallExpected"):
        out["warnings"].append({"code": "analysis.small_expected_counts",
                                "message": f"{out['smallExpected']} expected counts are below 5."})
    out["confidenceLevel"] = level
    out["interpretation"] = NOTE
    return out
