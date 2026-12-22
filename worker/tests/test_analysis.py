import json

import numpy
import pytest
import statsmodels.api as sm
from scipy import stats
from scipy.optimize import curve_fit

X = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0]
Y = [2.1, 3.9, 6.2, 7.8, 10.1, 12.2]
S = [0.1, 0.2, 0.1, 0.3, 0.2, 0.1]
CSV = "x,y,s\n" + "".join(f"{a},{b},{c}\n" for a, b, c in zip(X, Y, S))


def test_descriptive_against_scipy(worker):
    dataset = worker.open("v\n1\n2\n\"\"\n4\n8\ninf\n")
    out = worker("analysis.describe", datasetId=dataset)["columns"][0]
    data = numpy.array([1, 2, 4, 8.0])
    assert (out["n"], out["missing"], out["nonFiniteExcluded"], out["ddof"]) == (4, 1, 1, 1)
    assert out["variance"] == pytest.approx(numpy.var(data, ddof=1))
    assert out["quantiles"][0]["value"] == pytest.approx(numpy.quantile(data, 0.25))
    interval = stats.t.interval(0.95, 3, loc=data.mean(), scale=stats.sem(data))
    ci = out["meanConfidenceInterval"]
    assert (ci["lower"], ci["upper"]) == pytest.approx(interval)
    assert "Student t" in ci["method"]


def test_too_little_data_warns(worker):
    out = worker("analysis.describe", datasetId=worker.open("v\n3\n"))["columns"][0]
    assert "variance" not in out and "meanConfidenceInterval" not in out and out["warnings"]


def test_correlation(worker):
    dataset = worker.open(CSV)
    for method, function in (("pearson", stats.pearsonr), ("spearman", stats.spearmanr)):
        out = worker("analysis.correlation", datasetId=dataset, columns=["x", "y"], method=method)
        assert out["matrix"][0][1] == pytest.approx(function(X, Y)[0])


@pytest.mark.parametrize("absolute", [True, False])
def test_weighted_sigma_meaning(worker, absolute):
    dataset = worker.open(CSV)
    out = worker("analysis.regression", datasetId=dataset, model="linear", y="y", x="x",
                 weights={"kind": "sigma", "column": "s", "sigma": "absolute" if absolute else "relative"})
    popt, pcov = curve_fit(lambda x, a, b: a + b * x, X, Y, sigma=S, absolute_sigma=absolute)
    assert [c["estimate"] for c in out["coefficients"]] == pytest.approx(popt)
    assert [c["standardError"] for c in out["coefficients"]] == pytest.approx(numpy.sqrt(numpy.diag(pcov)), rel=1e-6)
    assert out["weights"]["sigma"] in ("absolute", "relative")
    assert out["chiSquared"] > 0


def test_relative_weights_against_statsmodels(worker):
    dataset = worker.open(CSV)
    out = worker("analysis.regression", datasetId=dataset, model="linear", y="y", x="x",
                 weights={"kind": "weight", "column": "s"})
    reference = sm.WLS(Y, sm.add_constant(X), weights=S).fit()
    assert [c["estimate"] for c in out["coefficients"]] == pytest.approx(list(reference.params))
    assert [c["standardError"] for c in out["coefficients"]] == pytest.approx(list(reference.bse))
    assert out["rSquared"] == pytest.approx(reference.rsquared)


@pytest.mark.parametrize("content,params,code", [
    ("x,y\n1,1\n2,2\n", {}, "analysis.too_few_points"),
    ("x,y\n1,1\n1,2\n1,3\n", {}, "analysis.rank_deficient"),
    ("x,z,y\n1,0.1,1\n2,0.2,2\n3,0.3,2\n4,0.4,5\n", {"model": "multiple", "x": ["x", "z"]},
     "analysis.rank_deficient"),
    ("x,y\n1,1\n2,\n3,2\n4,4\n", {}, "analysis.missing_values"),
    ("x,y\n1,a\n2,b\n3,c\n", {}, "data.not_numeric"),
    ("x,y\n1,1\n2,2\n3,4\n", {"y": "nope"}, "data.unknown_column"),
    ("x,y,s\n1,1,0\n2,2,1\n3,4,1\n", {"weights": {"kind": "sigma", "column": "s", "sigma": "absolute"}},
     "analysis.invalid_weights"),
    ("x,y,s\n1,1,1\n2,2,1\n3,4,1\n", {"weights": {"kind": "sigma", "column": "s"}}, "request.invalid_params"),
])
def test_failing_regression(worker, content, params, code):
    request = {"model": "linear", "y": "y", "x": "x", **params, "datasetId": worker.open(content)}
    output = worker.tmp / "values.json"
    error = worker.error("analysis.regression", **request, values=[{"quantity": "n", "name": "N"}],
                         valuesPath=str(output))
    assert error.code == code
    assert not output.exists()


def test_missing_measurements_are_reported(worker):
    dataset = worker.open("x,y\n1,2\n2,NA\n3,6.1\n,7\n5,9.9\n6,12\n")
    out = worker("analysis.regression", datasetId=dataset, model="linear", y="y", x="x", missing="exclude")
    assert out["n"] == 4 and out["excludedRows"] == [[2, 2], [4, 4]]
    assert any(w["code"] == "analysis.rows_excluded" for w in out["warnings"])
    residuals = worker("dataset.page", datasetId=out["residualsDatasetId"])
    assert [r["row"] for r in residuals["rows"]] == [1, 3, 5, 6]


def test_constant_response_and_collinearity_warn(worker):
    out = worker("analysis.regression", datasetId=worker.open("x,y\n1,5\n2,5\n3,5\n"), model="linear",
                 y="y", x="x")
    codes = {w["code"] for w in out["warnings"]}
    assert "rSquared" not in out and {"analysis.zero_variance_response", "analysis.exact_fit"} <= codes
    near = "a,b,y\n" + "".join(f"{i},{i}.0000000{i % 3},{i * i}\n" for i in range(1, 9))
    out = worker("analysis.regression", datasetId=worker.open(near), model="multiple", y="y", x=["a", "b"])
    assert any(w["code"] == "analysis.ill_conditioned" for w in out["warnings"])


def test_values_document_and_record(worker):
    dataset = worker.open(CSV)
    worker("dataset.setMetadata", datasetId=dataset, metadata={"columns": {"x": {"unit": "deg"}, "y": {"unit": "1"}}})
    path = worker.tmp / "lift.values.json"
    out = worker("analysis.regression", datasetId=dataset, model="linear", y="y", x="x", valuesPath=str(path),
                 values=[{"quantity": "coefficient:x", "name": "Slope", "digits": 4, "uncertaintyDigits": 2},
                         {"quantity": "n", "name": "SampleCount"}])
    document = json.loads(path.read_text(encoding="utf-8"))
    assert document == out["valuesDocument"]
    slope = document["values"][0]
    assert slope["unit"] == "deg^-1" and slope["sampleCount"] == 6
    assert len(slope["value"].replace(".", "").lstrip("0")) == 4
    record = out["record"]
    assert record["inputs"][0]["lineage"]["source"]["sha256"].startswith("sha256:")
    assert record["units"] == [{"column": "x", "unit": "deg"}, {"column": "y", "unit": "1"}]
    assert record["libraries"]["scipy"]
    error = worker.error("analysis.regression", datasetId=dataset, model="linear", y="y", x="x",
                         values=[{"quantity": "n", "name": "A1"}])
    assert error.code == "values.name"


def test_values_keep_trailing_zeros():
    from litcius_worker.values import decimal_string

    assert decimal_string(0.104, 4) == "0.1040"
    assert decimal_string(21.0, 2) == "21"
    assert decimal_string(2.1e-4, 2) == "0.00021"
    assert decimal_string(2.1e-7, 2) == "2.1e-07"
    assert decimal_string(123456.0, 2) == "1.2e+05"
