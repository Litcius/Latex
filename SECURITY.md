# Security

## Threat model

An imported project is attacker-controlled: `.tex`, `.latexmkrc`, images, ZIP
entries, file names and `.litcius/project.json`.

| Risk | Control |
| --- | --- |
| `\write18` shell escape | `-no-shell-escape` always passed; enabling it requires project trust |
| `.latexmkrc` runs Perl | `latexmk -norc` unless the project is trusted |
| Malicious `extraArgs` in project config | Ignored unless trusted; the config can never name an executable |
| TeX writing outside the project | `openout_any=p` |
| TeX reading outside the project | `openin_any=p` where the installation honours it; otherwise trust is required (below) |
| LuaLaTeX has a Lua runtime with file access | Requires trust |
| ZIP traversal, symlinks, bombs | Entry validation, links skipped, size and count limits |
| Path traversal through IPC | Every path is relative, normalized and checked after resolving links |
| Layout Edit mode compiles a second time | Same restrictions as a build, never shell escape, no Biber or other tools; the positions it writes are read as untrusted input and the source to edit comes from the project's own parsed files |
| Previews of pictures in Visual mode compile parts of the document by themselves | The same engine, trust rules and limits as a build, never shell escape or extra arguments. TeX works in `.litcius/preview`, removed after each render and left out of sync and ZIP files; no file of yours is written, and the page is cached in the app data folder |
| Runaway compiler | Timeout and cancellation kill the whole process tree |
| Links in an opened folder that lead outside it | Untrusted builds are refused and the links listed |
| Build directory pointing at user files | Must be empty or already used by Litcius; clean deletes only compiler output |
| Tectonic cannot enforce TeX's file limits | Requires trust |
| Project `biber.conf` | `biber --noconf` unless trusted |
| Links in documents opening local programs or files | Only http, https and mailto reach the system, without attachments or embedded credentials |
| DOI lookup | Sent only on request, over HTTPS to an allowlist of resolvers, size-limited; the result is previewed as untrusted text |
| Update check | At start, at most daily, can be turned off: one request to `api.github.com` without a token or anything about the user; no redirects, size-limited; page and file addresses are built from the validated version |
| Malicious update | Downloaded only on request; installed only with a valid signature by the committed public key, for the offered version and this application, never a downgrade; no key, no installation |
| Script in the webview | Strict CSP, no remote content, no `eval` in PDF.js |

Trust is per project root, off by default, and stored outside the project.

**Reading is often not confined at all.** TeX Live 2026 made `openin_any` a
no-op on every system: its `texmf.cnf` says it "no longer has any effect", and
kpathsea's `tex-file.c` allows every read (`ChangeLog`, 2026-01-06), noting that
there were already obscure ways around it before. CI on Windows with TeX Live
2026 confirms this: with `openin_any=p`, every outside name, `../` included, is
allowed for reading and refused for writing. MiKTeX has its own settings.

Litcius therefore relies on the read limit only if the installation's own
`kpsewhich` refuses outside names, never on Windows or with MiKTeX. Otherwise,
only trusted projects and unchanged projects of the user's own compile
(`notTrusted`, `detail.reason` `unconfined` or `miktex`), and this covers plot
and diagram exports. **On older TeX Live the limit that is applied is, by
upstream's account, not airtight:** compile only documents you have reason to
trust.

**Biber runs code from documents.** It evaluates source map replacements as
Perl, and a document can declare them (`\DeclareSourcemap`), so filtering its
control file is not safe. Recent releases evaluate them in a Perl `Safe`
compartment, which narrows this but is not a security boundary (2.25 lists a
further execution fix); releases that many installations still have run
anything. Biber runs only for trusted projects and the user's
own unchanged ones (`detail.reason` `biber`). Imported and cloned projects that
use biblatex with Biber must be trusted to compile; BibTeX needs no trust.

**The user's own projects** are those created in Litcius on this computer whose
every file Litcius wrote itself, from a template or from the editor. A file
copied in, imported, pulled by a sync or changed by another program ends this
(`detail.changed` lists some), also if it is edited afterwards. Pictures and
PDFs do not count. Text pasted into the editor counts as the user's own, so
pasted TeX runs with these rights, Biber code included.

These controls are not a sandbox: a compiler vulnerability would run with the
user's privileges. OS-level sandboxing is on the roadmap.

## Credentials

GitHub tokens live only in the OS credential store and are never written to disk
in plain text. See [GitHub sync](docs/architecture/github-sync.md).

The private key for signing updates exists only as the repository secrets
`TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, given only
to the signing step of the manually started Installers workflow. The public key
is `crates/shell/update-key.pub`.

## Reporting

Report vulnerabilities privately through GitHub security advisories.
