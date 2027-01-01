# Litcius

[한국어](README.ko.md)

Two offline-first desktop applications for writing research. Your work stays in
ordinary files on your computer; no account is needed. Early version: expect
faults and keep copies of your originals.

| Application | What it does | You also need |
| --- | --- | --- |
| **Litcius TeX** | Write LaTeX in source or visual mode, build tables, equations, figures, plots and diagrams, move figures in the PDF, cite from Zotero, save to GitHub | TeX Live or MiKTeX |
| **Litcius Data Analysis** | Import data, run statistics and fits, make plots, publish figures, tables and values your manuscript includes | Nothing: it brings its own Python |

The interfaces are in English or Korean.

| | English | 한국어 |
| --- | --- | --- |
| Install | [install.md](docs/user-guide/install.md) | [install.ko.md](docs/user-guide/install.ko.md) |
| Litcius TeX manual | [Manual](docs/user-guide/README.md) | [사용 설명서](docs/user-guide/README.ko.md) |
| Data Analysis manual | [Manual](docs/user-guide/data-analysis.md) | [사용 설명서](docs/user-guide/data-analysis.ko.md) |
| Beta testers | [Guide](docs/user-guide/beta.md) | [안내](docs/user-guide/beta.ko.md) |

Downloads are on the [Releases page](https://github.com/litcius/latex/releases).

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

- A real Zotero (tests use a stand-in).
- Signing in to and saving to the real GitHub (tests use a mock).
- Running the Windows installers of 0.2.0.
- The system keyring on Windows and macOS.
- macOS: only an automatic check that the applications start; no person has used them.
- Journal document classes (IEEEtran, elsarticle, REVTeX, acmart) with layout editing.

A project can contain code that acts on your computer. Read
[SECURITY.md](SECURITY.md) before trusting one.

## License

[GPL-3.0-only](LICENSE). The document templates in `templates/` are
[MIT](templates/LICENSE), so what you write from them is yours.
