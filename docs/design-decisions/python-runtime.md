# Shipping the Python runtime

Data Analysis needs CPython and the packages in `worker/requirements.txt`, offline, on Windows,
macOS and Linux. Status: **decided**: the runtime is bundled with Litcius Data Analysis, not with
Litcius TeX. The sizes and comparison below were made before the decision, with pandas and
statsmodels included. The application does not ship those two (`worker/requirements.txt`).

## Built runtime

The runtime `packaging/python/build.py` produces, from its reports (2026-12-23):

| System | Unpacked | `tar.gz` | `tar.xz` |
| --- | --- | --- | --- |
| Windows x64 | 244 MB | 87 MB | 54 MB |
| macOS arm64 | 198 MB | 68 MB | 45 MB |
| Linux x64 | 323 MB | 106 MB | 72 MB |

## Sizes before the decision

Checked on 2026-12-22.

| Item | Size | How checked |
| --- | --- | --- |
| python-build-standalone 20261215, CPython 3.13 `install_only_stripped` | Windows x64 22 MB, macOS arm64 23 MB, Linux x64 32 MB (download) | HTTP headers of the release assets |
| Wheels, Windows x64: NumPy 2.5.5, SciPy 1.18.1, pandas 3.1.2, statsmodels 0.15.0 | 13 + 37 + 11 + 11 = 71 MB | PyPI metadata |
| The same installed on Linux x64, without pip, tests and caches | about 200 MB; 39 MB as `tar.xz`, 61 MB as `tar.gz` | Installed and measured here |

These led to the estimate of 60-100 MB more per installer.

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

## Decision and prototype

Bundle python-build-standalone with packages pinned by hash, installed at build time, only in the
Data Analysis installer. `packaging/python/build.py` builds it and `.github/workflows/python-runtime.yml`
(run by hand) builds it on all three systems. It has run successfully on all three (run 51210550422),
and the installers of run 51216037862 passed their `--check-runtime` smoke test on Windows and Linux.
**Not verified:** macOS signing (below), and the bundled runtime on macOS.

The host must start it as `python -I -B -m litcius_worker`, and set `MPLCONFIGDIR` to a writable
folder if a plotting library needs one.

### macOS signing

Every Mach-O file must be signed with the hardened runtime and a timestamp: all extension modules
(`*.so`), all libraries (`*.dylib`, including those under `scipy/.dylibs` and `numpy/.dylibs` if the
wheels have them), then the interpreter in `bin/`, then the application. The build writes the exact
list, in signing order, to `macos-sign.txt` by reading file headers. Nothing has been signed yet.

### Replacing the LGPL library

On Linux and macOS libquadmath is a separate file beside SciPy; the build fails if it is not. A user
can replace it; on macOS they must then sign the application again themselves, which is to be
described in the user guide. On Windows the library may be linked into the OpenBLAS DLL of the SciPy
wheel: **check the wheel's licence file before release**.

Sources: [python-build-standalone releases](https://github.com/astral-sh/python-build-standalone/releases),
[distribution notes](https://gregoryszorc.com/docs/python-build-standalone/main/distributions.html),
[PyPI](https://pypi.org/project/scipy/),
[Apple: signing third-party libraries](https://developer.apple.com/forums/thread/679044).
