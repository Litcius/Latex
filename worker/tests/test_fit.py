import numpy
import pytest
from scipy.optimize import curve_fit

X = [0.5, 1, 1.5, 2, 3, 4, 5]
NOISE = [0.02, -0.03, 0.01, 0.04, -0.02, 0.01, -0.01]


def csv(function):
    return "x,y,s\n" + "".join(f"{x},{function(x) + e},{0.1 + 0.01 * i}\n" for i, (x, e) in enumerate(zip(X, NOISE)))


@pytest.mark.parametrize("model,function", [
    ("exponential", lambda x: 2 * numpy.exp(0.3 * x)), ("logarithmic", lambda x: 1 + 2 * numpy.log(x)),
    ("power", lambda x: 1.5 * x**0.7),
])
def test_named_models_against_scipy(worker, model, function):
    dataset = worker.open(csv(function))
    out = worker("analysis.fit", datasetId=dataset, model=model, y="y", x="x")
    forms = {"exponential": lambda x, a, b: a * numpy.exp(b * x), "logarithmic": lambda x, a, b: a + b * numpy.log(x),
             "power": lambda x, a, b: a * x**b}
    y = [float(v) for v in worker.cells(dataset, "y")]
    popt, pcov = curve_fit(forms[model], numpy.array(X), y, p0=[1, 0.5])
    assert [c["estimate"] for c in out["coefficients"]] == pytest.approx(popt, rel=1e-6)
    assert [c["standardError"] for c in out["coefficients"]] == pytest.approx(numpy.sqrt(numpy.diag(pcov)), rel=1e-5)
    assert out["convergence"]["converged"] and "transformed" in out["convergence"]["startingValuesSource"]
    assert worker("dataset.page", datasetId=out["residualsDatasetId"])["total"] == 7


def custom(worker, content, expression, parameters, **params):
    return dict(datasetId=worker.open(content), model="custom", expression=expression, y="y", x=["x"],
                parameters=parameters, **params)


def test_weights_bounds_and_values(worker):
    request = custom(worker, csv(lambda x: 2 * x + 1), "a*x + b", [
        {"name": "a", "start": 1, "max": 1.5}, {"name": "b", "start": 0}])
    out = worker("analysis.fit", **request, values=[{"quantity": "coefficient:a", "name": "Slope"}])
    assert out["coefficients"][0]["atBound"] and out["coefficients"][0]["estimate"] == pytest.approx(1.5)
    assert any(w["code"] == "fit.at_bound" for w in out["warnings"])
    assert out["valuesDocument"]["values"][0]["name"] == "Slope"
    request["parameters"] = [{"name": "a", "start": 1}, {"name": "b", "start": 0}]
    request["weights"] = {"kind": "sigma", "sigma": "absolute", "column": "s"}
    weighted = worker("analysis.fit", **request)
    reference = worker("analysis.regression", datasetId=request["datasetId"], model="linear", y="y", x="x",
                       weights=request["weights"])
    for got, expected in zip(weighted["coefficients"], reversed(reference["coefficients"])):
        assert got["estimate"] == pytest.approx(expected["estimate"], rel=1e-9)
        assert got["standardError"] == pytest.approx(expected["standardError"], rel=1e-9)


LINE = "x,y\n1,2\n2,4.1\n3,5.9\n4,8\n"


@pytest.mark.parametrize("expression,parameters,extra,code", [
    ("a*b*x", [("a", 1), ("b", 1)], {}, "fit.unidentifiable"),
    ("a*x + 0*b", [("a", 1), ("b", 1)], {}, "fit.unidentifiable"),
    ("a*exp(b*x)", [("a", 1), ("b", 5)], {"maxEvaluations": 2}, "fit.not_converged"),
    ("a*ln(x-b)", [("a", 1), ("b", 5)], {}, "fit.invalid_start"),
    ("__import__('os')", [("a", 1)], {}, "expression.invalid"),
    ("where(x > 0, a, 0)", [("a", 1)], {}, "fit.unsupported_model"),
    ("a*z", [("a", 1)], {}, "request.invalid_params"),
    ("x", [("a", 1)], {}, "request.invalid_params"),
])
def test_failed_fits_give_no_result(worker, expression, parameters, extra, code):
    request = custom(worker, LINE, expression, [{"name": n, "start": s} for n, s in parameters], **extra)
    before = len(worker.session.datasets)
    assert worker.error("analysis.fit", **request).code == code
    assert len(worker.session.datasets) == before


def test_domain_and_start_requirements(worker):
    dataset = worker.open("x,y\n0,1\n1,2\n2,3\n")
    assert worker.error("analysis.fit", datasetId=dataset, model="power", y="y", x="x").code == "fit.domain"
    mixed = worker.open("x,y\n1,-1\n2,2\n3,3\n")
    assert worker.error("analysis.fit", datasetId=mixed, model="exponential", y="y", x="x").code == "fit.no_start"
