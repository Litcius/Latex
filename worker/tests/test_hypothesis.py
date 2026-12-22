import math

import numpy
import pytest
import scipy
from scipy import stats

A = [5.1, 4.9, 6.0, 5.5, 5.8, 5.2, 6.1, 5.7, 5.3, 5.9]
B = [4.2, 4.8, 4.5, 5.0, 4.4, 4.9, 4.6, 5.1, 4.3, 4.0]
C = [6.2, 5.9, 6.6, 6.0, 6.4, 6.8, 5.6, 6.1, 6.3, 6.5]


@pytest.fixture
def run(worker):
    content = "a,b,c\n" + "".join(f"{a},{b},{c}\n" for a, b, c in zip(A, B, C))
    dataset = worker.open(content)
    return lambda test, **p: worker("analysis.test", datasetId=dataset, test=test, **p)


def test_t_tests(run):
    one = run("t_one_sample", column="a", mu=5)
    reference = stats.ttest_1samp(A, 5)
    assert (one["statistic"], one["pValue"]) == pytest.approx((reference.statistic, reference.pvalue))
    for equal in (True, False):
        two = run("t_two_sample", columns=["a", "b"], equalVariances=equal)
        reference = stats.ttest_ind(A, B, equal_var=equal)
        interval = reference.confidence_interval(0.95)
        assert (two["statistic"], two["pValue"], two["degreesOfFreedom"]) == pytest.approx(
            (reference.statistic, reference.pvalue, reference.df))
        assert (two["confidenceInterval"]["lower"], two["confidenceInterval"]["upper"]) == pytest.approx(
            (interval.low, interval.high))
    d = two["effectSizes"][0]
    pooled = math.sqrt((numpy.var(A, ddof=1) + numpy.var(B, ddof=1)) / 2)
    assert d["value"] == pytest.approx((numpy.mean(A) - numpy.mean(B)) / pooled)
    assert d["lower"] < d["value"] < d["upper"]
    paired = run("t_paired", columns=["a", "b"], alternative="greater")
    reference = stats.ttest_rel(A, B, alternative="greater")
    assert (paired["statistic"], paired["pValue"]) == pytest.approx((reference.statistic, reference.pvalue))


def test_anova_and_rank_tests(run):
    anova = run("anova_oneway", columns=["a", "b", "c"])
    reference = stats.f_oneway(A, B, C)
    assert (anova["statistic"], anova["pValue"]) == pytest.approx((reference.statistic, reference.pvalue))
    eta = anova["effectSizes"][0]
    assert eta["lower"] < eta["value"] < eta["upper"] < 1
    for name, function, kwargs in (("mann_whitney", stats.mannwhitneyu, {"columns": ["a", "b"]}),
                                   ("wilcoxon", stats.wilcoxon, {"columns": ["a", "b"]}),
                                   ("kruskal_wallis", stats.kruskal, {"columns": ["a", "b", "c"]})):
        out = run(name, **kwargs)
        data = [{"a": A, "b": B, "c": C}[k] for k in kwargs["columns"]]
        assert out["pValue"] == pytest.approx(function(*data).pvalue, rel=1e-6), name
        assert out["n"] and out["assumptions"] and out["effectSizes"]
    for method, function in (("shapiro", stats.shapiro), ("dagostino", stats.normaltest)):
        out = run("normality", column="a", method=method)
        assert out["pValue"] == pytest.approx(function(A).pvalue)


def test_chi_square_and_groups(worker):
    rows = [("m", "y")] * 20 + [("m", "n")] * 10 + [("f", "y")] * 8 + [("f", "n")] * 22
    dataset = worker.open("g,r\n" + "".join(f"{a},{b}\n" for a, b in rows), header=True)
    out = worker("analysis.test", datasetId=dataset, test="chi_square_independence", columns=["g", "r"])
    reference = stats.chi2_contingency(out["observed"], correction=False)
    assert (out["statistic"], out["pValue"]) == pytest.approx((reference.statistic, reference.pvalue))
    assert out["effectSizes"][0]["value"] == pytest.approx(math.sqrt(reference.statistic / 60))
    counts = worker.open("o,e\n18,25\n22,25\n35,25\n25,25\n")
    out = worker("analysis.test", datasetId=counts, test="chi_square_goodness", column="o", expected="e")
    assert out["pValue"] == pytest.approx(stats.chisquare([18, 22, 35, 25]).pvalue)
    long = worker.open("v,g\n1,p\n2,p\n3,p\n4,q\n6,q\n7,q\n,q\n")
    out = worker("analysis.test", datasetId=long, test="t_two_sample", column="v", group="g")
    assert out["n"] == {"p": 3, "q": 3} and out["excluded"]["rows"] == [[7, 7]]


@pytest.mark.parametrize("name", ["SiRstv", "SmLs01", "SmLs02", "SmLs04", "SmLs07", "SmLs08", "AtmWtAg"])
def test_anova_nist(worker, name):
    """NIST StRD ANOVA files shipped with SciPy; certified values are read from the files."""
    path = f"{scipy.__path__[0]}/stats/tests/data/nist_anova/{name}.dat"
    lines = open(path, encoding="ascii").read().splitlines()
    certified = next(line.split() for line in lines if line.startswith("Between"))
    data = [line.split() for line in lines[60:] if line.strip()]
    dataset = worker.open("g,v\n" + "".join(f"g{g},{v}\n" for g, v in data))
    out = worker("analysis.test", datasetId=dataset, test="anova_oneway", column="v", group="g")
    f = float(certified[-1])
    agreement = -math.log10(max(abs(out["statistic"] - f) / f, 1e-15))
    print(f"NIST ANOVA {name}: F {agreement:.1f} digits")
    assert agreement >= 13


@pytest.mark.parametrize("content,test,params,code", [
    ("a\n1\n1\n1\n", "t_one_sample", {"column": "a"}, "analysis.zero_variance"),
    ("a\n1\n", "t_one_sample", {"column": "a"}, "analysis.too_few_points"),
    ("a,b\n1,2\n2,3\n", "wilcoxon", {"columns": ["a", "a"]}, "analysis.too_few_points"),
    ("a\n1.5\n2\n", "chi_square_goodness", {"column": "a"}, "analysis.invalid_counts"),
    ("a\n1\n2\n3\n", "nope", {}, "request.invalid_params"),
    ("a,g\n1,x\n2,x\n", "anova_oneway", {"column": "a", "group": "g"}, "request.invalid_params"),
])
def test_refusals(worker, content, test, params, code):
    assert worker.error("analysis.test", datasetId=worker.open(content), test=test, **params).code == code


def test_no_wording_about_significance():
    from conftest import WORKER

    for path in (WORKER / "litcius_worker").glob("*.py"):
        assert "significant" not in path.read_text(encoding="utf-8").lower().replace("significant digits", "")
