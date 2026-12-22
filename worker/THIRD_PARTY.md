# Worker dependencies

Versions and hashes: `requirements.txt` (runtime), `requirements-dev.txt` (tests only).
Download sizes are the PyPI wheels for CPython 3.13; installed sizes were measured on Linux x86-64
without tests and caches unless stated.

| Package | Version | Licence | Wheel: Windows x64 / macOS arm64 / Linux x64 | Installed (Linux) |
| --- | --- | --- | --- | --- |
| numpy | 2.5.5 | BSD-3-Clause and 0BSD, MIT, Zlib, CC0-1.0 | 12.6 / 5.5-10.7 / 15.7 MB | 22 MB + 23 MB bundled libraries |
| scipy | 1.18.1 | BSD-3-Clause; bundled libraries, see below | 36.6 / 20.5-28.7 / 35.3 MB | 63 MB + 30 MB bundled libraries |
| openpyxl | 3.1.5 | MIT | 0.25 MB | 1.4 MB |
| et-xmlfile | 2.0.0 | MIT | 0.02 MB | 0.1 MB |
| defusedxml | 0.7.1 | PSF | 0.03 MB | 0.1 MB |

The NumPy and SciPy wheels carry OpenBLAS and GCC runtime libraries, and SciPy's includes
libquadmath (LGPL-2.1-or-later); see `docs/design-decisions/python-runtime.md`. Their notices must be
shipped and the LGPL library stay replaceable. This is the one exception to "permissive only".
Windows and macOS installed sizes are not measured.

Development only, not bundled: pytest (MIT), statsmodels (BSD-3-Clause, with pandas, patsy),
jsonschema (MIT).

`tests/data/nist_strd.json` holds NIST StRD data and certified values (public domain), taken from the
test sources of GSL 2.7.1. No GSL code is included.

## Table engine: no dataframe library yet

The worker needs exact accounting of removed rows, the source digits of unchanged cells, and a
byte-for-byte defined output on every platform. A small columnar table of its own gives these;
neither pandas nor Polars is a runtime dependency. If a dataframe library becomes necessary, pandas
is the choice, because statsmodels (design decision 17, for later statistics) already requires it, so
Polars would add a second engine.
