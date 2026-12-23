import io
import zipfile

import openpyxl
import pytest


def preview(worker, content, suffix=".csv", **options):
    return worker("import.preview", path=worker.file(content, suffix), options=options)


def codes(result):
    return {i["code"] for i in result["issues"]}


@pytest.mark.parametrize("encoding,expected", [("utf-8", "utf-8"), ("utf-8-sig", "utf-8-sig"),
                                               ("utf-16", "utf-16"), ("cp949", "cp949")])
def test_encodings(worker, encoding, expected):
    out = preview(worker, "온도,값\n실온,1\n".encode(encoding))
    assert out["options"]["encoding"] == expected
    assert [c["name"] for c in out["columns"]] == ["온도", "값"]
    assert out["preview"][0]["cells"] == ["실온", "1"]


def test_decimal_comma_semicolon_scientific(worker):
    out = preview(worker, "t;v\n0,5;1,2E-03\n1,5;3,4D+02\n")
    assert (out["options"]["delimiter"], out["options"]["decimal"]) == (";", ",")
    assert out["preview"][0]["cells"] == ["0.5", "1.2e-03"]
    assert out["preview"][1]["cells"] == ["1.5", "3.4e+02"]


def test_scientific_text_with_comments_and_units(worker):
    out = preview(worker, "# run 7\n# probe A\n alpha   cl\n (deg)   (-)\n -1.0   .5\n  2.0   +1.\n", ".txt")
    assert out["options"]["delimiter"] == "whitespace" and out["options"]["unitsRow"]
    assert [c["unit"] for c in out["columns"]] == ["deg", "-"]
    assert [r["cells"] for r in out["preview"]] == [["-1.0", "0.5"], ["2.0", "1"]]
    assert "import.comments" in codes(out)


def test_types_missing_and_leading_zeros(worker):
    out = preview(worker, "id,n,flag,x\n007,1,true,NA\n008,2,false,2.5\n009,,true,-999\n")
    assert [c["type"] for c in out["columns"]] == ["text", "integer", "boolean", "number"]
    assert out["preview"][0]["cells"] == ["007", "1", "true", None]
    assert {"import.leading_zero", "import.possible_missing_token"} <= codes(out)
    assert out["preview"][2]["cells"][3] == "-999"


@pytest.mark.parametrize("content,code", [
    (b"a,b\n1,2\n3\n4,5,6\n", "import.bad_rows"),
    (b'a,b\n1,"2\n', "import.malformed"),
    (b"", "import.empty"),
    (b"a,b\n1,\x00\x00\x00\x00\x00\n" + b"x" * 8, None),
    (b"\x93NUMPY\x01\x00", "import.unsupported"),
    (b"\x80\x04K\x01.", "import.unsupported"),
    (b"a,b\n1," + b"9" * 40000 + b"\n", "import.malformed"),
])
def test_invalid_files(worker, content, code):
    error = worker.error("dataset.open", path=worker.file(content), options={})
    if code:
        assert error.code == code


def test_bad_rows_are_listed_and_excluded_only_on_request(worker):
    path = worker.file("a,b\n1,2\n3\n\n4,5\n")
    error = worker.error("dataset.open", path=path)
    assert error.details["rows"] == [{"line": 3, "fields": 1}]
    out = worker("dataset.open", path=path, options={"badRows": "exclude"})
    assert out["rows"] == 2
    assert {"import.rows_excluded", "import.blank_lines"} <= codes(out)


def test_ambiguity_needs_a_decision(worker):
    path = worker.file("v\nfoo\n1\n2\n3\n4\n5\n")
    error = worker.error("dataset.open", path=path)
    assert error.code == "import.ambiguous"
    out = worker("dataset.open", path=path, options={"columnTypes": [{"index": 0, "type": "number"}],
                                                     "badValues": "missing", "header": True})
    assert "import.values_set_missing" in codes(out)
    assert worker.cells(out["datasetId"], "v")[0] is None
    error = worker.error("dataset.open", path=path,
                         options={"header": True, "columnTypes": [{"index": 0, "type": "number"}]})
    assert error.code == "import.bad_values" and error.details["lines"] == [2]


def test_delimiter_override(worker):
    out = preview(worker, "a,b;c\n1,2;3\n4,5;6\n", delimiter=",", decimal=".")
    assert [c["name"] for c in out["columns"]] == ["a", "b;c"]


def test_raw_file_untouched_and_hash_checked(worker):
    path = worker.file("a,b\r\n1,2\r\n")
    before = open(path, "rb").read()
    out = worker("dataset.open", path=path)
    assert open(path, "rb").read() == before
    assert worker.error("dataset.open", path=path, expectedHash="sha256:" + "0" * 64).code == "file.changed"
    assert worker.error("dataset.write", datasetId=out["datasetId"], path=path).code == "file.exists"
    assert open(path, "rb").read() == before
    assert worker.error("dataset.open", path="relative.csv").code == "file.path"
    assert worker.error("dataset.open", path=str(worker.tmp)).code == "file.not_regular"


def test_json(worker):
    out = preview(worker, '[{"a": 1.50, "b": "x"}, {"a": null, "b": "y"}]', ".json")
    assert [r["cells"] for r in out["preview"]] == [["1.50", "x"], [None, "y"]]
    out = preview(worker, '{"a": [1, 2], "b": [true, false]}', ".json")
    assert [c["type"] for c in out["columns"]] == ["integer", "boolean"]
    for bad in ('{"a":[1],"b":[1,2]}', '[{"a":{}}]', "[" * 100000, '[{"a":1,"a":2}]'):
        assert worker.error("dataset.open", path=worker.file(bad, ".json")).code.startswith("import.")


def workbook(worker, rows, name="book.xlsx"):
    book = openpyxl.Workbook()
    for row in rows:
        book.active.append(row)
    path = worker.tmp / name
    book.save(path)
    return str(path)


def test_xlsx(worker):
    path = workbook(worker, [["x", "y", "note"], [1, 2.5, "a"], [2, None, None], [3, "=1+1", "c"]])
    out = worker("import.preview", path=path)
    assert [c["type"] for c in out["columns"]] == ["integer", "number", "text"]
    assert [r["cells"] for r in out["preview"]] == [["1", "2.5", "a"], ["2", None, None], ["3", None, "c"]]
    assert "import.formula_without_value" in codes(out)
    assert worker.error("dataset.open", path=path).code == "import.ambiguous"
    error = worker.error("import.preview", path=path, options={"sheet": "nope"})
    assert error.code == "import.unknown_sheet"


def rewrite(path, part, content):
    out = io.BytesIO()
    with zipfile.ZipFile(path) as source, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
        for entry in source.infolist():
            if entry.filename != part:
                target.writestr(entry, source.read(entry))
        target.writestr(part, content)
    return out.getvalue()


def test_hostile_workbooks(worker):
    path = workbook(worker, [["x"], [1]])
    entities = (b'<?xml version="1.0"?><!DOCTYPE l [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]>'
                b"<sst>&b;</sst>")
    cases = [(rewrite(path, "xl/sharedStrings.xml", entities), "import.unsafe_xml"),
             (rewrite(path, "xl/sharedStrings.xml", entities.decode().encode("utf-16")), "import.unsafe_xml"),
             (rewrite(path, "xl/media/bomb.bin", b"\0" * 60_000_000), "limit.archive"),
             (b"PK\x03\x04garbage", "import.malformed"),
             (open(path, "rb").read()[:200], "import.malformed")]
    for content, code in cases:
        assert worker.error("dataset.open", path=worker.file(content, ".xlsx")).code == code


def test_file_size_limit(worker, monkeypatch):
    from litcius_worker import files

    path = worker.file("a\n1\n")
    monkeypatch.setattr(files.read_input, "__defaults__", (None, 2))
    assert worker.error("dataset.open", path=path).code == "limit.file_size"


def test_table_limit(worker):
    error = worker.error("dataset.open", path=worker.file(",".join("a" * 2001) + "\n"))
    assert error.code == "limit.table"


def test_preview_options_can_be_passed_back(worker):
    path = worker.file("# c\nt;v\n0,5;1\n1,5;2\n")
    proposed = worker("import.preview", path=path)["options"]
    assert worker("dataset.open", path=path, options=proposed)["rows"] == 2


def test_several_sheets_are_mentioned(worker):
    book = openpyxl.Workbook()
    book.active.append(["x"])
    book.active.append([1])
    book.create_sheet("second")
    path = worker.tmp / "two.xlsx"
    book.save(path)
    out = worker("import.preview", path=str(path))
    assert "import.sheet" in codes(out) and out["sheets"] == ["Sheet", "second"]


@pytest.mark.parametrize("units", ["V,A,W", "kV,mA,MW", "\u03a9,\u00b0C,s", "mV,W/m^2,K"])
def test_si_symbols_mark_a_units_row(worker, units):
    out = worker("import.preview", path=worker.file(f"voltage,current,power\n{units}\n1,2,3\n4,5,6\n"))
    assert out["options"]["unitsRow"] is True and out["rows"] == 2
    assert [c.get("unit") for c in out["columns"]] == units.split(",")


@pytest.mark.parametrize("content", [
    "group,grade\nA,V\nB,W\nC,A\n",
    "subject,score\nA,-\nB,3\nC,4\n",
    "site,state,value\nV,MA,\nW,NY,3\nA,CA,4\n",
    "phase,reading\nA,5\nB,6\nC,7\n",
    "id,type\ns,m\ng,K\nN,J\n",
])
def test_one_letter_text_is_not_a_units_row(worker, content):
    out = worker("import.preview", path=worker.file(content))
    assert out["options"]["unitsRow"] is False
    assert out["rows"] == 3
