# Security

## Threat model

An imported project is attacker-controlled: `.tex`, `.latexmkrc`, images, ZIP
entries, file names and `.litcius/project.json`.

| Risk | Control |
| --- | --- |
| `\write18` shell escape | `-no-shell-escape` always passed; enabling it requires project trust |
| `.latexmkrc` runs Perl | `latexmk -norc` unless the project is trusted |
| Malicious `extraArgs` in project config | Ignored unless trusted; the config can never name an executable |
| TeX reading or writing outside the project | `openin_any=p`, `openout_any=p` |
| LuaLaTeX has a Lua runtime with file access | Requires trust |
| ZIP traversal, symlinks, bombs | Entry validation, links skipped, size and count limits |
| Path traversal through IPC | Every path is relative, normalized and checked after resolving links |
| Runaway compiler | Timeout and cancellation kill the whole process tree |
| Script in the webview | Strict CSP, no remote content, no `eval` in PDF.js |

Trust is per project root, off by default, and stored outside the project.

These controls are not a sandbox: a compiler vulnerability would run with the
user's privileges. OS-level sandboxing is on the roadmap.

## Credentials

No feature currently stores credentials. Remote sync will use the OS credential
store; tokens must never be written to disk in plain text.

## Reporting

Report vulnerabilities privately through GitHub security advisories.
