# Shipping the Python runtime (open)

Data Analysis needs CPython with NumPy, SciPy, pandas and statsmodels, offline, on Windows, macOS
and Linux. Status: recommendation, not decided.

## Sizes

Checked on 2026-12-22.

| Item | Size | How checked |
| --- | --- | --- |
| python-build-standalone 20261215, CPython 3.13 `install_only_stripped` | Windows x64 22 MB, macOS arm64 23 MB, Linux x64 32 MB (download) | HTTP headers of the release assets |
| Wheels, Windows x64: NumPy 2.5.5, SciPy 1.18.1, pandas 3.1.2, statsmodels 0.15.0 | 13 + 37 + 11 + 11 = 71 MB | PyPI metadata |
| The same installed on Linux x64, without pip, tests and caches | about 200 MB; 39 MB as `tar.xz`, 61 MB as `tar.gz` | Installed and measured here |

So bundling adds roughly 60-100 MB to an installer and 300 MB or less on disk. The installed size of
the runtime itself and the size of a real installer on each system are **not verified**.

## Options

| | Bundled python-build-standalone | User-installed Python | Download on demand |
| --- | --- | --- | --- |
| Installer | +60-100 MB | none | none |
| Offline | works from the start | only if the user already has the packages | fails until downloaded once |
| Reproducibility | exact, locked versions | unknown versions | exact if pinned by hash |
| Signing | we sign every native library (about 200) | not our files | downloaded code outside the signed app |
| Support burden | low | high (paths, versions, broken environments) | medium (hosting, proxies, partial downloads) |
| Infrastructure | none | none | a download host, which the specification leaves to others |

## Licences

CPython is under the PSF licence; NumPy, SciPy, pandas, statsmodels and patsy are BSD (PyPI
metadata). The NumPy and SciPy wheels also carry OpenBLAS and GCC Fortran runtime libraries (GPL with
the runtime library exception), and SciPy's includes libquadmath, which is LGPL-2.1-or-later (seen in
the wheel licence files and SBOM). This is wider than design decision 8, so the notices must be
shipped and the LGPL library stay replaceable. The licences of the libraries built into
python-build-standalone are listed in its metadata; **not verified** file by file, and copyleft
modules (GDBM, per its technical notes) must be checked.

## macOS and Windows signing

Notarization requires every nested binary to be signed with the hardened runtime and a timestamp,
inside out. Apple forum reports show that signed scientific extensions can still fail to load and may
need entitlement exceptions. **Not verified** with Tauri or this stack; try it early. Windows needs no
signature to load `.pyd` files, but unsigned installers trigger warnings.

## Recommendation

Bundle python-build-standalone with packages pinned by hash, installed at build time, only in the
Data Analysis installer (Litcius TeX stays unchanged). It is the only option that meets offline use
and reproducibility. Additionally allow an advanced setting that points to the user's interpreter,
recorded in provenance as an unmanaged environment.

Sources: [python-build-standalone releases](https://github.com/astral-sh/python-build-standalone/releases),
[distribution notes](https://gregoryszorc.com/docs/python-build-standalone/main/distributions.html),
[PyPI](https://pypi.org/project/scipy/),
[Apple: signing third-party libraries](https://developer.apple.com/forums/thread/679044).
