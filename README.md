# Litcius

Two offline-first desktop applications for writing research. Your work stays in
ordinary files on your computer; no account is needed. Early version: expect
faults and keep copies of your originals.

| Application | What it does | You also need |
| --- | --- | --- |
| **Litcius TeX** | Write LaTeX in source or visual mode, build tables, equations, figures, plots and diagrams, compile, resize and move figures in the PDF, save to GitHub | TeX Live or MiKTeX (on Windows, latexmk also needs Perl) |
| **Litcius Data Analysis** | Import data, process it, run statistics, fits and tests, make plots, publish figures, tables and values your manuscript includes | Nothing: it brings its own Python |

The interfaces are in English or Korean.

## Install

Installers are **unsigned**, so your system warns you. They are on the project's
*Releases* page; if a release has no files attached yet, ask whoever invited you,
or build from source. Windows: `-setup.exe`. macOS (Apple silicon): `.dmg`.
Linux: `.deb` or `.AppImage`.

Guides: [Litcius TeX](docs/user-guide/README.md) ([한국어](docs/user-guide/README.ko.md)),
[Data Analysis](docs/user-guide/data-analysis.md) ([한국어](docs/user-guide/data-analysis.ko.md)),
[beta testers](docs/user-guide/beta.md).

## Build from source

Needs stable Rust, Node 22 and the
[Tauri system prerequisites](https://tauri.app/start/prerequisites/).

```sh
npm ci
# Litcius TeX
cd src-tauri && npx tauri build

# Litcius Data Analysis (also Python 3.13 and zstd); from the repository root
python packaging/python/build.py --out ../litcius-runtime
cd apps/data-analysis/src-tauri && npx tauri build --config tauri.runtime.conf.json
```

Installers appear in `target/release/bundle/`. To work on the code, see
[docs/development](docs/development/README.md).

## Not tested yet

- Signing in to and saving to the real GitHub (tests use a mock).
- The system keyring on Windows and macOS.
- macOS installers have never been opened by a person.
- Journal document classes (IEEEtran, elsarticle, REVTeX, acmart) with layout editing.
- Anything added after commit `72f4419`, on Windows and macOS.

A project can contain code that acts on your computer. Read
[SECURITY.md](SECURITY.md) before trusting one.

## License

[GPL-3.0-only](LICENSE). The document templates in `templates/` are
[MIT](templates/LICENSE), so what you write from them is yours.
