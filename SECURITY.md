# Security

## Threat model

An imported project is attacker-controlled: `.tex`, `.latexmkrc`, images, ZIP
entries, file names and `.litcius/project.json`.

| Risk | Control |
| --- | --- |
| `\write18` shell escape | `-no-shell-escape` always passed; enabling it requires project trust |
| `.latexmkrc` runs Perl | `latexmk -norc` unless the project is trusted |
| Malicious `extraArgs` in project config | Ignored unless trusted; the config can never name an executable |
| TeX reading or writing outside the project | `openin_any=p`, `openout_any=p`; see below for the limits |
| LuaLaTeX has a Lua runtime with file access | Requires trust |
| ZIP traversal, symlinks, bombs | Entry validation, links skipped, size and count limits |
| Path traversal through IPC | Every path is relative, normalized and checked after resolving links |
| Runaway compiler | Timeout and cancellation kill the whole process tree |
| Links in an opened folder that lead outside it | Untrusted builds are refused and the links listed |
| Build directory pointing at user files | Must be empty or already used by Litcius; clean deletes only compiler output |
| Tectonic cannot enforce TeX's file limits | Requires trust |
| Project `biber.conf` | `biber --noconf` unless trusted |
| Links in documents opening local programs or files | Only http, https and mailto reach the system, without attachments or embedded credentials |
| DOI lookup | Sent only on request, over HTTPS to an allowlist of resolvers, size-limited; the result is previewed as untrusted text |
| Script in the webview | Strict CSP, no remote content, no `eval` in PDF.js |

Trust is per project root, off by default, and stored outside the project.

**Where reads cannot be confined.** `openin_any=p` is relied on only for TeX Live
on Linux and macOS. On Windows, CI showed TeX Live opening an absolute
`C:/...` path despite it (cause not yet established), and MiKTeX has its own
settings. There, Litcius compiles only projects that are trusted or were created
by Litcius on this computer (`notTrusted`, `detail.reason` `unconfined` or
`miktex`); this covers plot and diagram exports too. A project created in Litcius
can still read outside its folder there, including after content is pasted or
synced into it: only compile what you trust.

**biber does not apply `openin_any`** on any system. An untrusted document using
biblatex can name a bibliography file outside its folder, and its entries then
appear in the PDF. Only files that parse as bibliography data are exposed.

These controls are not a sandbox: a compiler vulnerability would run with the
user's privileges. OS-level sandboxing is on the roadmap.

## Credentials

GitHub tokens live only in the OS credential store and are never written to disk
in plain text. See [GitHub sync](docs/architecture/github-sync.md).

## Reporting

Report vulnerabilities privately through GitHub security advisories.
