#!/usr/bin/env python3
"""Builds the Python runtime that Litcius Data Analysis ships.

Run it on the system it builds for, with any Python 3.12 or later:

    python packaging/python/build.py --out <folder outside the repository>

On Linux it can also put the Windows runtime together, with Python 3.13 and
`--target x86_64-pc-windows-msvc`. The archive and every wheel are checked
against the same hashes, but nothing of the result can be run here: no smoke
test, so it has to be tried on Windows.

Needs the `zstd` program on PATH, to read the licences of the full release.
It fetches a pinned python-build-standalone release, installs
worker/requirements.txt (hashes required, wheels only), adds litcius_worker,
collects licence texts, removes what is not needed, compiles bytecode and then
proves that the result starts isolated, imports data, fits and draws, and never
writes into its own folder.

The host sets MPLCONFIGDIR to a writable folder that it keeps between starts.
Matplotlib builds its font cache there once. Without it, Matplotlib uses the
user's home folder, or a temporary folder rebuilt at every start.
"""

import argparse
import hashlib
import json
import os
import platform
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
RELEASE = "20261215"
VERSION = "3.13.18"
BASE = f"https://github.com/astral-sh/python-build-standalone/releases/download/{RELEASE}"
INDEX = "https://pypi.org/simple"
# From the release's SHA256SUMS. `full` is read only for licences and metadata.
TARGETS = {
    "x86_64-unknown-linux-gnu": {
        "runtime": "ff74eb4cbfedf13968cb04545b4626bbcd1c05bf976f7dbaa625cb5143ef44b7",
        "full": ("pgo+lto", "c7446c04b81330391f2c1da0a72bc83fef5ecb125f66e3de584d0955ce11143a"),
    },
    "aarch64-unknown-linux-gnu": {
        "runtime": "6ba18019c976442543df14609e3c8d32943a85dff417900cea3fc9290a61748d",
        "full": ("pgo+lto", "ab618cd301e5868469a7226485fb769f8fa87bd5a1c37e45d0b926e01667583a"),
    },
    "x86_64-pc-windows-msvc": {
        "runtime": "8eeb270d51cc9cd544cb6c314719f170b251859b61016ec7915494d016ef5932",
        "full": ("pgo", "3a46491073f9dfbd0174fc62cba52e0432e17becc531a5cb8e3502e9000540d8"),
    },
    "aarch64-apple-darwin": {
        "runtime": "d48c41b0e03bb060c3a87e18b00e4b1947671fb0286fa6c9066e1637f40c82c8",
        "full": ("pgo+lto", "6ad47cac88184b0b23167ac7554c3a11f73f455c0df8420f4c32ec18a992759a"),
    },
    "x86_64-apple-darwin": {
        "runtime": "f42a1c210e73a27dcbecb5bafc0ef6733b5d9f2606c73fc714ecef3e3428cfc0",
        "full": ("pgo+lto", "b6f820dda322f480ac51012a3ea5ae5ea3a6bfb805dcd6869421e18c20d237f9"),
    },
}
# Standard library parts the worker never uses.
UNUSED_STDLIB = [
    "test", "idlelib", "tkinter", "turtledemo", "turtle.py", "ensurepip", "venv",
    # Tk itself is removed below; linuxdeploy (AppImage) fails on what needs it.
    "lib-dynload/_tkinter.*",
    "lib2to3", "pydoc_data", "config-3.13-*",
]
UNUSED_TOP = [
    "include", "share", "libs", "tcl", "lib/pkgconfig", "lib/tcl*", "lib/tk*",
    "lib/itcl*", "lib/thread*", "lib/libtcl*", "lib/libtk*", "Scripts",
    "DLLs/_tkinter.pyd", "DLLs/tcl*.dll", "DLLs/tk*.dll",
]
LICENCE_NAMES = ("licen", "copying", "notice", "authors", "copyright")
MACHO_MAGIC = {
    b"\xcf\xfa\xed\xfe", b"\xce\xfa\xed\xfe", b"\xfe\xed\xfa\xcf",
    b"\xfe\xed\xfa\xce", b"\xca\xfe\xba\xbe",
}


def host_target():
    machine = platform.machine().lower()
    arch = {"amd64": "x86_64", "x86_64": "x86_64", "arm64": "aarch64", "aarch64": "aarch64"}.get(machine)
    suffix = {"Linux": "unknown-linux-gnu", "Windows": "pc-windows-msvc", "Darwin": "apple-darwin"}.get(
        platform.system())
    target = f"{arch}-{suffix}"
    if target not in TARGETS:
        raise SystemExit(f"no pinned runtime for {platform.system()} {machine}")
    return target


def step(message):
    print(f"==> {message}", flush=True)


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as file:
        for block in iter(lambda: file.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def fetch(name, expected, cache):
    path = cache / name
    if not path.is_file():
        step(f"Downloading {name}")
        partial = path.with_name(path.name + ".part")
        request = urllib.request.Request(f"{BASE}/{name.replace('+', '%2B')}",
                                         headers={"User-Agent": "runtime-build"})
        with urllib.request.urlopen(request, timeout=120) as response, open(partial, "wb") as file:
            shutil.copyfileobj(response, file)
        partial.replace(path)
    actual = sha256(path)
    if actual != expected:
        path.unlink()
        raise SystemExit(f"{name}: SHA-256 is {actual}, expected {expected}")
    return path


def layout(runtime, windows):
    if windows:
        return runtime / "python.exe", runtime / "Lib"
    return runtime / "bin" / "python3", runtime / "lib" / "python3.13"


def run(command, **options):
    shown = [str(part) for part in command]
    print("+", " ".join("<inline script>" if "\n" in part else part for part in shown), flush=True)
    return subprocess.run([str(part) for part in command], check=True, **options)


def install(python, site, requirements):
    run([python, "-I", "-m", "pip", "--isolated", "install", "--require-hashes",
         "--only-binary=:all:", "--no-deps", "--no-compile", "--no-cache-dir",
         "--index-url", INDEX, "-r", requirements])
    run([python, "-I", "-m", "pip", "--isolated", "check"])
    shutil.copytree(REPO / "worker" / "litcius_worker", site / "litcius_worker",
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))


def extract_licences(zstd, full, scratch):
    """licenses/ and PYTHON.json of the full release. Python 3.13 cannot read zstd itself."""
    plain = scratch / "full.tar"
    run([zstd, "-d", "-q", "-f", full, "-o", plain])
    with tarfile.open(plain) as tar:
        wanted = [m for m in tar if m.name.startswith("python/licenses/") or m.name == "python/PYTHON.json"]
        tar.extractall(scratch, members=wanted, filter="data")
    plain.unlink()


def install_windows(site, requirements):
    """The same pinned wheels, unpacked for Windows by the pip of this system."""
    # pip judges markers by the system it runs on, not by the one it installs for.
    lines = requirements.read_text(encoding="utf-8").splitlines()
    if any(";" in line.split("#")[0] for line in lines):
        raise SystemExit("requirements with environment markers cannot be installed for another system")
    # Without --no-deps: a dependency that is not pinned with a hash stops pip,
    # which stands in for `pip check`.
    run([sys.executable, "-I", "-m", "pip", "--isolated", "install", "--require-hashes",
         "--only-binary=:all:", "--platform", "win_amd64", "--implementation", "cp",
         "--python-version", "3.13", "--abi", "cp313", "--target", site, "--upgrade",
         "--no-compile", "--no-cache-dir", "--index-url", INDEX, "-r", requirements])
    # Launchers for this system, not for Windows.
    shutil.rmtree(site / "bin", ignore_errors=True)
    shutil.rmtree(site / "share", ignore_errors=True)  # manual pages
    shutil.copytree(REPO / "worker" / "litcius_worker", site / "litcius_worker",
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))


def collect_licences(runtime, stdlib, site, full, out, zstd):
    """Every licence text of the interpreter, what is linked into it, and the wheels."""
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    components = []
    interpreter = out / "cpython"
    interpreter.mkdir()
    # The Windows builds keep it beside python.exe.
    text = next((p for p in (stdlib / "LICENSE.txt", runtime / "LICENSE.txt") if p.is_file()), None)
    if text is None:
        raise SystemExit("the interpreter ships no LICENSE.txt")
    shutil.copy(text, interpreter / "LICENSE.txt")
    with tempfile.TemporaryDirectory() as scratch:
        extract_licences(zstd, full, Path(scratch))
        root = Path(scratch) / "python"
        if not (root / "licenses").is_dir() or not (root / "PYTHON.json").is_file():
            raise SystemExit("the full distribution has no licenses/ and PYTHON.json")
        shutil.copytree(root / "licenses", interpreter / "linked-libraries")
        shutil.copy(root / "PYTHON.json", interpreter / "PYTHON.json")
    for info in sorted(site.glob("*.dist-info")):
        name = info.name.removesuffix(".dist-info")
        if name.split("-")[0] == "pip":
            continue
        texts = [p for p in info.rglob("*") if p.is_file()
                 and (any(n in p.name.lower() for n in LICENCE_NAMES)
                      or "licenses" in p.parts or "sboms" in p.parts or p.name == "METADATA")]
        for text in texts:
            target = out / name / text.relative_to(info)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(text, target)
        if not any(t.name != "METADATA" for t in texts):
            raise SystemExit(f"{name} ships no licence text; add it by hand before releasing")
        components.append(name)
    return components


def remove(path):
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)
    else:
        path.unlink(missing_ok=True)


def strip(runtime, stdlib, site, windows):
    for pattern in UNUSED_TOP:
        # Windows matches without case: "lib/thread*" would take Lib\threading.py.
        if windows and pattern.startswith("lib/"):
            continue
        for path in runtime.glob(pattern):
            remove(path)
    for pattern in UNUSED_STDLIB:
        for path in stdlib.glob(pattern):
            remove(path)
    for pattern in ("pip", "pip-*.dist-info", "setuptools", "setuptools-*.dist-info"):
        for path in site.glob(pattern):
            remove(path)
    scripts = runtime / "bin"
    if scripts.is_dir():
        for path in scripts.iterdir():
            if not path.name.startswith("python") or path.name.endswith("-config"):
                remove(path)
    for path in sorted(runtime.rglob("tests"), reverse=True):
        if path.is_dir():
            remove(path)
    for path in sorted(runtime.rglob("*")):
        if path.name == "__pycache__" and path.is_dir():
            remove(path)
        # Sources and headers for building extensions; the compiled modules are kept.
        elif path.suffix in (".pyi", ".c", ".h", ".hpp", ".pxd", ".pyx", ".a") and path.is_file():
            remove(path)


def flatten_links(runtime):
    """Installers copy what a link points to, so aliases would be shipped twice or more."""
    python = runtime / "bin" / "python3"
    if python.is_symlink():
        real = python.resolve()
        python.unlink()
        real.rename(python)
    for path in sorted(runtime.rglob("*")):
        if path.is_symlink():
            path.unlink()


def refuse_copyleft_modules(python, runtime):
    built_in = run([python, "-I", "-B", "-c", "import sys; print(' '.join(sys.builtin_module_names))"],
                   capture_output=True, text=True).stdout.split()
    present = [n for n in ("_gdbm",) if n in built_in or list(runtime.rglob(f"{n}.*"))]
    if present:
        raise SystemExit(f"GPL modules are present: {present}")


def refuse_copyleft_in_metadata(metadata, runtime):
    """As above, for an interpreter that cannot be asked what is built into it."""
    extensions = json.loads(metadata.read_text(encoding="utf-8"))["build_info"]["extensions"]
    present = [n for n in ("_gdbm",) if n in extensions or list(runtime.rglob(f"{n}.*"))]
    if present:
        raise SystemExit(f"GPL modules are present: {present}")


def tree(root):
    """Everything about the folder that a write would change."""
    state = {}
    for path in root.rglob("*"):
        info = path.lstat()
        state[path.relative_to(root).as_posix()] = (
            stat.S_IFMT(info.st_mode), info.st_size if not path.is_dir() else 0, info.st_mtime_ns)
    return state


def set_writable(root, writable):
    for path in [root, *root.rglob("*")]:
        if not path.is_symlink():
            mode = path.stat().st_mode
            path.chmod(mode | stat.S_IWUSR if writable else mode & ~0o222)


PROBE = """
import importlib, importlib.metadata, json, os, sys
assert sys.flags.isolated and sys.flags.no_user_site and sys.flags.ignore_environment
assert sys.flags.dont_write_bytecode
root = os.path.realpath(sys.argv[1])
outside = [p for p in sys.path if not os.path.realpath(p).startswith(root)]
assert not outside, outside
# The import names come from each distribution's RECORD: they often differ from
# its own name (python-dateutil is dateutil, pillow is PIL).
names = set()
for dist in importlib.metadata.distributions():
    found = set()
    for file in dist.files or ():
        first, last = file.parts[0], file.name
        if not last.endswith((".py", ".pyd", ".so")):
            continue
        name = first.split(".")[0] if len(file.parts) == 1 else first
        if name.isidentifier() and name != "__pycache__":
            found.add(name)
    assert found, "nothing to import in " + dist.metadata["Name"]
    names |= found
for name in sorted(names):
    module = importlib.import_module(name)
    # A namespace package has a path but no file.
    for place in [module.__file__] if module.__file__ else list(module.__path__):
        assert os.path.realpath(place).startswith(root), name
import numpy, scipy.linalg, scipy.stats
assert numpy.allclose(scipy.linalg.solve([[2.0, 0.0], [0.0, 4.0]], [2.0, 4.0]), [1.0, 1.0])
assert abs(scipy.stats.norm.cdf(0.0) - 0.5) < 1e-12
print(" ".join(sorted(names)))
"""
MAKE_XLSX = """
import sys, openpyxl
book = openpyxl.Workbook()
book.active.append(["x", "y"])
for x in range(1, 11):
    book.active.append([x, 2 * x + 1 + (x % 3) / 10])
book.save(sys.argv[1])
"""


class Worker:
    """One run of the shipped worker, spoken to as the host does."""

    def __init__(self, isolated, env, cwd, log):
        self.log = log
        with open(log, "wb") as errors:
            self.started = time.monotonic()
            self.process = subprocess.Popen(isolated + ["-m", "litcius_worker"], env=env, cwd=cwd,
                                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors)
        self.watchdog = threading.Timer(300, self.process.kill)
        self.watchdog.start()
        self.count = 0
        self.call("handshake", protocol={"major": 1, "minor": 0})
        self.seconds = time.monotonic() - self.started

    def call(self, method, **params):
        self.count += 1
        request = {"id": str(self.count), "method": method, "params": params}
        self.process.stdin.write((json.dumps(request) + "\n").encode())
        self.process.stdin.flush()
        while True:
            line = self.process.stdout.readline()
            if not line:
                raise SystemExit(f"the worker stopped at {method}:\n{self.errors()}")
            reply = json.loads(line)
            if reply.get("id") == request["id"] and "event" not in reply:
                break
        if "result" not in reply:
            raise SystemExit(f"{method} failed: {reply.get('error')}\n{self.errors()}")
        return reply["result"]

    def errors(self):
        return self.log.read_text(encoding="utf-8", errors="replace")[-4000:]

    def stop(self):
        try:
            self.call("shutdown")
            self.process.wait(timeout=60)
        finally:
            self.watchdog.cancel()
            if self.process.poll() is None:
                self.process.kill()
                self.process.wait()
            self.process.stdin.close()
            self.process.stdout.close()


def exercise(worker, scratch):
    """What a user does first: import CSV and XLSX, fit, draw."""
    csv = worker.call("dataset.open", path=str(scratch / "data.csv"))
    xlsx = worker.call("dataset.open", path=str(scratch / "data.xlsx"))
    if (csv["rows"], xlsx["rows"]) != (10, 10):
        raise SystemExit(f"imported {csv['rows']} CSV and {xlsx['rows']} XLSX rows, expected 10 each")
    fit = worker.call("analysis.fit", datasetId=xlsx["datasetId"], model="custom", expression="a*x + b",
                      x=["x"], y="y", parameters=[{"name": "a", "start": 1}, {"name": "b", "start": 0}])
    slope = fit["coefficients"][0]["estimate"]
    if not 1.9 < slope < 2.1:
        raise SystemExit(f"the fitted slope is {slope}, expected about 2")
    config = {"schemaVersion": "1.0", "size": {"width": 100, "height": 70}, "dpi": 150, "panels": [
        {"title": "Smoke test", "series": [
            {"data": "d", "type": "scatter", "x": "x", "y": "y", "label": "data"},
            {"data": "d", "type": "fit", "x": "x", "y": "y", "model": "linear", "band": "confidence"}]}]}
    outputs = [{"format": f, "path": str(scratch / f"plot.{f}")} for f in ("pdf", "png")]
    worker.call("plot.render", config=config, datasets={"d": xlsx["datasetId"]}, outputs=outputs)
    for output, magic in zip(outputs, (b"%PDF-", b"\x89PNG\r\n")):
        data = Path(output["path"]).read_bytes()
        if not data.startswith(magic) or len(data) < 2000:
            raise SystemExit(f"the {output['format']} plot is not a usable file")


def font_cache(folder):
    return {p.name: p.stat().st_mtime_ns for p in folder.glob("fontlist*.json")}


def smoke(python, runtime):
    """Returns how long the first and second start took, in seconds."""
    with tempfile.TemporaryDirectory() as scratch:
        scratch = Path(scratch)
        marker = scratch / "escaped"
        trap, temporary, cache = scratch / "trap", scratch / "tmp", scratch / "app data" / "mpl"
        trap.mkdir()
        temporary.mkdir()
        poison = f"open({str(marker)!r}, 'w').close()\nraise SystemExit(9)\n"
        for name in ("numpy.py", "sitecustomize.py", "usercustomize.py", "startup.py", "litcius_worker.py"):
            (trap / name).write_text(poison, encoding="utf-8")
        (scratch / "data.csv").write_text(
            "x,y\n" + "".join(f"{x},{2 * x + 1}\n" for x in range(1, 11)), encoding="utf-8")
        env = {
            "PYTHONPATH": str(trap), "PYTHONHOME": str(trap), "PYTHONUSERBASE": str(trap),
            "PYTHONSTARTUP": str(trap / "startup.py"), "HOME": str(scratch), "USERPROFILE": str(scratch),
            "TMPDIR": str(temporary), "TEMP": str(temporary), "TMP": str(temporary),
            "MPLCONFIGDIR": str(cache), "PATH": os.defpath,
        }
        # Windows finds its fonts through these.
        env.update({k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR") if k in os.environ})
        before = tree(runtime)
        set_writable(runtime, False)
        try:
            isolated = [str(python), "-I", "-B"]
            run(isolated + ["-c", PROBE, str(runtime)], env={**env, "MPLBACKEND": "Agg"}, cwd=trap, timeout=300)
            run(isolated + ["-c", MAKE_XLSX, str(scratch / "data.xlsx")], env=env, cwd=trap, timeout=300)
            shutil.rmtree(cache, ignore_errors=True)
            step("Running the worker: first start builds the font cache")
            worker = Worker(isolated, env, trap, scratch / "first.log")
            first = worker.seconds
            try:
                exercise(worker, scratch)
            finally:
                worker.stop()
            built = font_cache(cache)
            if not built:
                raise SystemExit("Matplotlib did not put its font cache in MPLCONFIGDIR")
            step("Running the worker again: the font cache must be reused")
            worker = Worker(isolated, env, trap, scratch / "second.log")
            second = worker.seconds
            worker.stop()
            if font_cache(cache) != built:
                raise SystemExit("the second start rebuilt the font cache")
            strays = sorted(p.name for p in temporary.glob("matplotlib*"))
            if strays:
                raise SystemExit(f"Matplotlib used a temporary cache folder: {strays}")
        finally:
            set_writable(runtime, True)
        if marker.exists():
            raise SystemExit("the runtime ran code from the environment or the current folder")
        after = tree(runtime)
        changed = sorted(k for k in before.keys() | after.keys() if before.get(k) != after.get(k))
        if changed:
            raise SystemExit(f"the runtime wrote into its own folder: {changed[:20]}")
    return round(first, 1), round(second, 1)


def mach_o_files(runtime):
    found = []
    for path in runtime.rglob("*"):
        if path.is_file() and not path.is_symlink():
            with open(path, "rb") as file:
                if file.read(4) in MACHO_MAGIC:
                    found.append(path.relative_to(runtime).as_posix())
    # Sign inside out: libraries and extensions first, the interpreter last.
    return sorted(found, key=lambda p: (p.startswith("bin/"), -p.count("/"), p))


def archive_size(runtime, kind, out):
    path = out / f"runtime.tar.{kind}"
    with tarfile.open(path, f"w:{kind}") as archive:
        archive.add(runtime, arcname="python")
    return path.stat().st_size


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, required=True, help="output folder, outside the repository")
    parser.add_argument("--cache", type=Path, help="download cache, default <out>/cache")
    parser.add_argument("--requirements", type=Path, default=REPO / "worker" / "requirements.txt")
    parser.add_argument("--target", choices=["x86_64-pc-windows-msvc"],
                        help="on Linux: put the Windows runtime together, untested")
    args = parser.parse_args()
    out = args.out.resolve()
    if out == REPO or REPO in out.parents:
        raise SystemExit("--out must be outside the repository: the runtime is never committed")
    zstd = shutil.which("zstd")
    if not zstd:
        raise SystemExit("zstd is not on PATH. Install it first (apt-get install zstd, "
                         "brew install zstd or choco install zstandard) and run this again.")
    cross = args.target is not None and platform.system() != "Windows"
    target = args.target or host_target()
    # The bytecode is compiled by this interpreter, for the one that is shipped.
    if cross and (platform.system() != "Linux" or sys.version_info[:2] != (3, 13)):
        raise SystemExit("--target needs Linux and Python 3.13")
    step(f"Building the Python {VERSION} runtime for {target}")
    windows = "windows" in target
    pins = TARGETS[target]
    cache = (args.cache or out / "cache").resolve()
    cache.mkdir(parents=True, exist_ok=True)
    prefix = f"cpython-{VERSION}+{RELEASE}-{target}"
    archive = fetch(f"{prefix}-install_only_stripped.tar.gz", pins["runtime"], cache)
    build, full_hash = pins["full"]
    full = fetch(f"{prefix}-{build}-full.tar.zst", full_hash, cache)

    step("Unpacking the interpreter")
    runtime = out / "python"
    if runtime.exists():
        set_writable(runtime, True)
        shutil.rmtree(runtime)
    with tarfile.open(archive) as tar:
        tar.extractall(out, filter="data")
    python, stdlib = layout(runtime, windows)
    site = stdlib / "site-packages"

    step("Installing the hashed requirements and the worker")
    if cross:
        install_windows(site, args.requirements.resolve())
    else:
        install(python, site, args.requirements.resolve())
    step("Collecting licence texts")
    components = collect_licences(runtime, stdlib, site, full, out / "licences", zstd)
    step("Removing unused files")
    strip(runtime, stdlib, site, windows)
    flatten_links(runtime)
    if cross:
        refuse_copyleft_in_metadata(out / "licences" / "cpython" / "PYTHON.json", runtime)
    else:
        refuse_copyleft_modules(python, runtime)
    step("Compiling bytecode")
    compiler = sys.executable if cross else python
    run([compiler, "-I", "-m", "compileall", "-q", "-j", "0", "-s", runtime,
         "--invalidation-mode", "unchecked-hash", stdlib])
    first = second = None
    if cross:
        step("NOT TESTED: this system cannot run the runtime; try it on Windows")
    else:
        step("Smoke test on a read-only runtime")
        first, second = smoke(python, runtime)
    shutil.copytree(out / "licences", runtime / "licences", dirs_exist_ok=True)

    lgpl = sorted(p.relative_to(runtime).as_posix() for p in runtime.rglob("*quadmath*") if p.is_file())
    # libquadmath exists only for x86_64; 64-bit Arm has no such library.
    if target.startswith("x86_64") and not windows and any(c.startswith("scipy-") for c in components) and not lgpl:
        raise SystemExit("libquadmath (LGPL) is not a file of its own; it must stay replaceable")
    step("Measuring and compressing")
    files = [p for p in runtime.rglob("*") if p.is_file() and not p.is_symlink()]
    report = {
        "target": target,
        "python": VERSION,
        "smokeTested": not cross,
        "release": RELEASE,
        "requirementsSha256": sha256(args.requirements),
        "components": components,
        "lgplLibraries": lgpl,
        "files": len(files),
        "unpackedBytes": sum(p.stat().st_size for p in files),
        "tarGzBytes": archive_size(runtime, "gz", out),
        "tarXzBytes": archive_size(runtime, "xz", out),
        "firstStartSeconds": first,
        "secondStartSeconds": second,
    }
    if "apple" in target:
        signing = mach_o_files(runtime)
        (out / "macos-sign.txt").write_text("".join(f"{p}\n" for p in signing), encoding="utf-8")
        report["machOFiles"] = len(signing)
    (out / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    sys.exit(main())
