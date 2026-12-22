"""NIST StRD nonlinear regression. data/nist_nls/*.dat are the NIST files as distributed in the source
archive of lmfit 1.3.4 on PyPI (NIST data, public domain)."""

import math
import re
from pathlib import Path

import pytest


FOLDER = Path(__file__).parent / "data" / "nist_nls"
GAUSS = "b1*exp(-b2*x) + b3*exp(-(x-b4)**2 / b5**2) + b6*exp(-(x-b7)**2 / b8**2)"
CUBIC = "(b1 + b2*x + b3*x**2 + b4*x**3) / (1 + b5*x + b6*x**2 + b7*x**3)"
LANCZOS = "b1*exp(-b2*x) + b3*exp(-b4*x) + b5*exp(-b6*x)"
MODELS = {
    "Bennett5": "b1 * (b2+x)**(-1/b3)", "BoxBOD": "b1*(1-exp(-b2*x))",
    "Chwirut1": "exp(-b1*x)/(b2+b3*x)", "Chwirut2": "exp(-b1*x)/(b2+b3*x)", "DanWood": "b1*x**b2",
    "ENSO": "b1 + b2*cos(2*pi*x/12) + b3*sin(2*pi*x/12) + b5*cos(2*pi*x/b4) + b6*sin(2*pi*x/b4)"
            " + b8*cos(2*pi*x/b7) + b9*sin(2*pi*x/b7)",
    "Eckerle4": "(b1/b2) * exp(-0.5*((x-b3)/b2)**2)", "Gauss1": GAUSS, "Gauss2": GAUSS, "Gauss3": GAUSS,
    "Hahn1": CUBIC, "Kirby2": "(b1 + b2*x + b3*x**2) / (1 + b4*x + b5*x**2)",
    "Lanczos1": LANCZOS, "Lanczos2": LANCZOS, "Lanczos3": LANCZOS,
    "MGH09": "b1*(x**2+x*b2) / (x**2+x*b3+b4)", "MGH10": "b1*exp(b2/(x+b3))",
    "MGH17": "b1 + b2*exp(-x*b4) + b3*exp(-x*b5)", "Misra1a": "b1*(1-exp(-b2*x))",
    "Misra1b": "b1*(1-(1+b2*x/2)**(-2))", "Misra1c": "b1*(1-(1+2*b2*x)**(-0.5))", "Misra1d": "b1*b2*x*((1+b2*x)**(-1))",
    "Nelson": "b1 - b2*x1*exp(-b3*x2)", "Rat42": "b1 / (1+exp(b2-b3*x))", "Rat43": "b1 / ((1+exp(b2-b3*x))**(1/b4))",
    "Roszman1": "b1 - b2*x - atan(b3/(x-b4))/pi", "Thurber": CUBIC,
}


def read(name):
    lines = (FOLDER / f"{name}.dat").read_text(encoding="ascii", errors="replace").splitlines()
    parameters, rss, data, start = [], None, [], None
    for k, line in enumerate(lines):
        if match := re.match(r"\s*b\d+\s*=\s*(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*$", line):
            parameters.append(tuple(float(v) for v in match.groups()))
        if line.startswith("Residual Sum of Squares:"):
            rss = float(line.split(":")[1])
        if re.match(r"Data:\s+y\s+x", line):
            start = k + 1
    for line in lines[start:]:
        if line.strip():
            data.append(line.split())
    return parameters, rss, data


def csv(name, data):
    if name == "Nelson":
        # The certified model is for log(y).
        return "y,x1,x2\n" + "".join(f"{math.log(float(y))!r},{a},{b}\n" for y, a, b in data)
    return "y,x\n" + "".join(f"{y},{x}\n" for y, x in data)


def digits(actual, certified):
    error = abs(actual - certified) / abs(certified)
    return 11.0 if error == 0 else min(11.0, -math.log10(error))


def run(worker, name, start):
    parameters, rss, data = read(name)
    x = ["x1", "x2"] if name == "Nelson" else ["x"]
    dataset = worker.open(csv(name, data))
    out = worker("analysis.fit", datasetId=dataset, model="custom", expression=MODELS[name], y="y", x=x,
                 maxEvaluations=20000,
                 parameters=[{"name": f"b{k + 1}", "start": row[start]} for k, row in enumerate(parameters)])
    estimate = min(digits(c["estimate"], row[2]) for c, row in zip(out["coefficients"], parameters, strict=True))
    error = min(digits(c["standardError"], row[3]) for c, row in zip(out["coefficients"], parameters, strict=True))
    return estimate, error, digits(out["residualSumOfSquares"], rss) if rss > 1e-20 else None


@pytest.mark.parametrize("start", [0, 1], ids=["start1", "start2"])
@pytest.mark.parametrize("name", sorted(MODELS))
def test_nist_nonlinear(worker, name, start):
    estimate, error, rss = run(worker, name, start)
    print(f"NIST {name} start{start + 1}: parameters {estimate:.1f}, standard errors {error:.1f}, rss {rss}")
    # Lanczos1 has residuals at the rounding level of its 14-digit data; its errors are not reproducible.
    assert estimate >= 6 and (error >= 5 or name == "Lanczos1") and (rss is None or rss >= 8)
