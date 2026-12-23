"""An independent reading of the two protocol documents and the schemas, without the Rust code."""

import hashlib
import json
import re

import jsonschema
import pytest
from conftest import FIXTURE, REPO

FIXTURES = REPO / "protocol" / "fixtures"
SCHEMAS = {p.name.split(".")[0]: json.loads(p.read_text(encoding="utf-8"))
           for p in (REPO / "protocol" / "schemas" / "v1").glob("*.json")}


def load(path):
    def pairs(items):
        assert len(items) == len(dict(items)), "repeated key"
        return dict(items)

    return json.loads(path.read_bytes().decode("utf-8-sig"), object_pairs_hook=pairs)


def cases(folder):
    return [pytest.param(p, id=f"{p.parent.name}/{p.name}") for p in sorted((FIXTURES / folder).rglob("*.json"))]


@pytest.mark.parametrize("path", cases("valid"))
def test_valid(path):
    jsonschema.validate(load(path), SCHEMAS[path.parent.name])


@pytest.mark.parametrize("path", cases("invalid"))
def test_invalid(path):
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(load(path), SCHEMAS[path.parent.name])


def macros(document):
    for v in document["values"]:
        yield v["name"]
        for key, suffix in (("unit", "Unit"), ("uncertainty", "Uncertainty"), ("sampleCount", "Count")):
            if key in v:
                yield v["name"] + suffix


@pytest.mark.parametrize("path", cases("semantic-invalid"))
def test_semantic_invalid_passes_the_schema_but_breaks_a_rule(path):
    document = load(path)
    jsonschema.validate(document, SCHEMAS[path.parent.name])
    if path.parent.name == "values":
        names = list(macros(document))
        assert len(names) != len(set(names))
    elif path.parent.name == "claim":
        assert ".." in document["anchor"]["path"].split("/")
    else:
        assert any(len(part.encode()) > 255 for part in document["path"].split("/"))


def number(text):
    mantissa, e, exponent = text.lower().partition("e")
    if e:
        return rf"\ensuremath{{{mantissa}\times 10^{{{int(exponent)}}}}}"
    return rf"\ensuremath{{{text}}}" if text.startswith("-") else text


def unit(text):
    def power(match):
        sign = r"\textminus{}" if match.group(2) else ""
        return rf"\textsuperscript{{{sign}{match.group(3)}}}"

    match = re.fullmatch(r"([^\^]*)(?:\^\{?(-?)(\d+)\}?)", text)
    return match.group(1) + power(match) if match else text


def test_value_macro_file_follows_section_6():
    """Covers only the constructs present in the fixture, not the whole escaping table."""
    relative = "results/values/aerodynamics.values.json"
    tex = "results/values/aerodynamics.tex"
    document = load(FIXTURE / relative)
    key = hashlib.sha256(tex.encode()).hexdigest()[:16]
    lines = ["% Generated from numeric values. Edits will be lost.",
             rf"\ifcsname litcius@values@{key}\endcsname\else",
             rf"\expandafter\def\csname litcius@values@{key}\endcsname{{}}%"]
    for v in document["values"]:
        fields = [("", number(v["value"]))]
        if "unit" in v:
            fields.append(("Unit", unit(v["unit"])))
        if "uncertainty" in v:
            fields.append(("Uncertainty", number(v["uncertainty"])))
        if "sampleCount" in v:
            fields.append(("Count", str(v["sampleCount"])))
        lines += [rf"\newcommand{{\{v['name']}{suffix}}}{{{body}}}" for suffix, body in fields]
    lines.append(r"\fi")
    # "KEY is ... of the file's workspace-relative path": the file is the .tex file.
    assert (FIXTURE / tex).read_bytes() == ("\n".join(lines) + "\n").encode()


def manifests():
    folder = FIXTURE / "results" / "manifests"
    out = {}
    for path in folder.glob("*.json"):
        document = load(path)
        jsonschema.validate(document, SCHEMAS["artifact-manifest"])
        assert path.stem == document["artifactId"]
        out[path.stem] = document
    return out


def sha(path):
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def test_workspace_artifacts_are_all_current():
    all_manifests = manifests()
    edges = load(FIXTURE / ".litcius" / "dependencies.json")["edges"]
    for artifact_id, manifest in all_manifests.items():
        assert sha(FIXTURE / manifest["path"]) == manifest["contentHash"], artifact_id
        inputs = set(manifest.get("dependencies", []))
        inputs |= {e["dependency"] for e in edges if e["dependent"] == artifact_id}
        assert inputs <= set(all_manifests), artifact_id
        recorded = manifest.get("generation", {}).get("inputs", {})
        # Section 4: an input without a recorded hash makes the state "unknown", not "current".
        unrecorded = inputs - set(recorded)
        if unrecorded:
            assert artifact_id == "manuscript", (artifact_id, unrecorded)
        for name, digest in recorded.items():
            assert name in inputs and digest == all_manifests[name]["contentHash"]


def test_json_documents_are_in_canonical_form():
    for path in [*(FIXTURE / "results").rglob("*.json"), *(FIXTURE / ".litcius").glob("*.json")]:
        canonical = json.dumps(load(path), sort_keys=True, indent=2, ensure_ascii=False) + "\n"
        assert path.read_bytes() == canonical.encode(), path.name
