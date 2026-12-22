"""NIST StRD reference problems. Provenance of the certified values: data/nist_strd.json.

Accuracy is the number of agreeing significant digits (-log10 of the relative error), capped at 15,
the precision the certified values are printed with.
"""

import json
import math
from pathlib import Path

import numpy
import pytest
import statsmodels.api as sm

DATA = json.loads((Path(__file__).parent / "data" / "nist_strd.json").read_text(encoding="utf-8"))


def digits(actual, certified):
    certified = float(certified)
    if actual == certified:
        return 15.0
    error = abs(actual - certified) / (abs(certified) or 1.0)
    return min(15.0, -math.log10(error))


def csv(columns):
    names = list(columns)
    rows = zip(*columns.values())
    return "\n".join([",".join(names), *(",".join(r) for r in rows)]) + "\n"


@pytest.mark.parametrize("name", sorted(DATA["univariate"]))
def test_univariate(worker, name):
    case = DATA["univariate"][name]
    dataset = worker.open(csv({"y": case["y"]}))
    out = worker("analysis.describe", datasetId=dataset)["columns"][0]
    mean, std = digits(out["mean"], case["mean"]), digits(out["std"], case["std"])
    print(f"NIST {name}: n={out['n']} mean {mean:.1f} digits, sd {std:.1f} digits")
    assert mean >= 14.5 and std >= 14.0


def fit(worker, case):
    if case["model"] == "multiple":
        names = [f"x{k}" for k in range(len(case["x"]))]
        columns = dict(zip(names, case["x"]))
    else:
        names, columns = ["x0"], {"x0": case["x"]}
    columns["y"] = case["y"]
    dataset = worker.open(csv(columns))
    params = {"datasetId": dataset, "model": case["model"], "y": "y", "x": names, "intercept": case["intercept"]}
    if case["model"] == "polynomial":
        params["degree"] = case["degree"]
    return worker("analysis.regression", **params)


@pytest.mark.parametrize("name", sorted(DATA["linear"]))
def test_linear(worker, name):
    case = DATA["linear"][name]
    result = fit(worker, case)
    got = result["coefficients"]
    estimate = min(digits(c["estimate"], e) for c, e in zip(got, case["coefficients"], strict=True))
    error = min(digits(c["standardError"], e) for c, e in zip(got, case["standardErrors"], strict=True))
    rss = digits(result["residualSumOfSquares"], case["rss"])
    print(f"NIST {name}: coefficients {estimate:.1f}, standard errors {error:.1f}, RSS {rss:.1f} digits; "
          f"scaled condition {result['conditionNumber']:.1e}")
    assert estimate >= 13 and error >= 13 and rss >= 13
    for key in ("rSquared", "residualStandardDeviation"):
        if key in case:
            assert digits(result[key], case[key]) >= 13


@pytest.mark.parametrize("name", ["Norris", "Longley", "NoInt1", "Pontius"])
def test_matches_statsmodels(worker, name):
    case = DATA["linear"][name]
    result = fit(worker, case)
    x = numpy.array(case["x"], dtype=float)
    if case["model"] == "polynomial":
        x = numpy.column_stack([x**d for d in range(1, case["degree"] + 1)])
    elif case["model"] == "multiple":
        x = x.T
    design = sm.add_constant(x) if case["intercept"] else x.reshape(len(x), -1)
    reference = sm.OLS(numpy.array(case["y"], dtype=float), design).fit(method="qr")
    got = result["coefficients"]
    # statsmodels works in binary doubles; its own accuracy limits the agreement.
    assert [c["estimate"] for c in got] == pytest.approx(list(reference.params), rel=1e-7)
    assert [c["standardError"] for c in got] == pytest.approx(list(reference.bse), rel=1e-7)
    assert [c["pValue"] for c in got] == pytest.approx(list(reference.pvalues), rel=1e-5, abs=1e-12)
    assert result["rSquared"] == pytest.approx(reference.rsquared, rel=1e-10)
    assert result["adjustedRSquared"] == pytest.approx(reference.rsquared_adj, rel=1e-10)


@pytest.mark.parametrize("name,coefficients", [("Wampler1", [1, 1, 1, 1, 1, 1]),
                                               ("Wampler2", [1, 0.1, 0.01, 0.001, 0.0001, 0.00001])])
def test_exact_polynomials(worker, name, coefficients):
    """Wampler's exact problems, rebuilt from their definition (recalled, not read from NIST):
    y is the polynomial itself at x = 0..20, so the exact answer is known by construction."""
    from decimal import Decimal

    exact = [Decimal(str(c)) for c in coefficients]
    y = [str(sum(c * (Decimal(x) ** k if k else 1) for k, c in enumerate(exact))) for x in range(21)]
    result = fit(worker, {"model": "polynomial", "degree": 5, "intercept": True,
                          "x": [str(x) for x in range(21)], "y": y})
    assert min(digits(c["estimate"], e) for c, e in zip(result["coefficients"], coefficients)) >= 14
    assert result["residualSumOfSquares"] < 1e-20
