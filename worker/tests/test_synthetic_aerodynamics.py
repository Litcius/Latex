"""The SYNTHETIC wind tunnel data of the protocol fixtures (invented numbers, not measurements)."""

import json
import shutil

import jsonschema
import numpy
import pytest
import statsmodels.api as sm
from conftest import FIXTURE, REPO

SCHEMAS = REPO / "protocol" / "schemas" / "v1"


def schema(name):
    return json.loads((SCHEMAS / f"{name}.schema.json").read_text(encoding="utf-8"))


def test_import_scope_fit_and_publishable_results(worker):
    raw = worker.tmp / "wind_tunnel.csv"
    shutil.copy(FIXTURE / "data" / "raw" / "wind_tunnel.csv", raw)
    metadata = json.loads((FIXTURE / "data" / "metadata" / "wind_tunnel.json").read_text(encoding="utf-8"))
    opened = worker("dataset.open", path=str(raw), metadata=metadata)
    assert opened["rows"] == 25 and opened["metadata"]["synthetic"] is True

    processed = worker.tmp / "linear.csv"
    out = worker.run(opened["datasetId"], {"op": "filter", "where": "alpha_deg <= 6"}, outputPath=str(processed))
    # Unchanged cells keep their source digits, so the result matches the fixture byte for byte.
    assert processed.read_bytes() == (FIXTURE / "data" / "processed" / "wind_tunnel_linear.csv").read_bytes()

    values_path = worker.tmp / "aerodynamics.values.json"
    fit = worker("analysis.regression", datasetId=out["datasetId"], model="linear", y="cl", x="alpha_deg",
                 valuesPath=str(values_path), values=[
                     {"quantity": "coefficient:alpha_deg", "name": "LiftCurveSlope", "digits": 4,
                      "uncertaintyDigits": 2},
                     {"quantity": "coefficient:intercept", "name": "LiftIntercept", "digits": 4},
                     {"quantity": "rSquared", "name": "LiftRegressionRSquared", "digits": 4},
                     {"quantity": "n", "name": "ExperimentalSampleCount"}])
    data = numpy.loadtxt(processed, delimiter=",", skiprows=1)
    reference = sm.OLS(data[:, 1], sm.add_constant(data[:, 0])).fit()
    assert [c["estimate"] for c in fit["coefficients"]] == pytest.approx(list(reference.params))
    assert fit["n"] == 21 and fit["coefficients"][1]["unit"] == "deg^-1"

    document = json.loads(values_path.read_text(encoding="utf-8"))
    jsonschema.validate(document, schema("values"))
    values = {v["name"]: v["value"] for v in document["values"]}
    fixture = json.loads((FIXTURE / "results" / "values" / "aerodynamics.values.json").read_text(encoding="utf-8"))
    for entry in fixture["values"]:
        assert float(values[entry["name"]]) == pytest.approx(float(entry["value"]), abs=2e-4), entry["name"]

    manifest = {"schemaVersion": "1.0", "artifactId": "a", "type": "numericalResult",
                "path": "results/values/a.values.json", "generation": fit["record"]["generation"]}
    jsonschema.validate(manifest, schema("artifact-manifest"))


def test_column_named_like_a_credential_still_gives_a_valid_manifest(worker):
    dataset = worker.open("token,password\n1,2\n2,3\n3,5\n")
    worker("dataset.setMetadata", datasetId=dataset, metadata={"columns": {"token": {"unit": "s"}}})
    fit = worker("analysis.regression", datasetId=dataset, model="linear", y="password", x="token")
    manifest = {"schemaVersion": "1.0", "artifactId": "a", "type": "statisticalModel", "path": "a.json",
                "generation": fit["record"]["generation"]}
    jsonschema.validate(manifest, schema("artifact-manifest"))
