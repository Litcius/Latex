# Zotero

Citing from Zotero in Litcius TeX: search, pick, and the citation and its `.bib` entry are there.
EndNote is not supported yet.

**Status:** written from the documented behaviour of Zotero's local API and Better BibTeX and tested
only against a stand-in (`crates/app/src/fake_zotero.rs`). It has not met a real Zotero; the
documentation could not be fetched while it was written.

## Parts

- `crates/app/src/zotero.rs` reads Zotero: `zoteroStatus`, `zoteroSearch`, `zoteroItems` (types in
  `src/platform/types.ts`). It writes no file.
- `@litcius/latex-model` (`src/zotero.ts`) plans the `.bib` changes: `planZoteroAdd`,
  `planZoteroRefresh`, `zoteroLinks`. The screen writes them through the editor's buffers, so they are
  revision-checked and undoable.

## Zotero

The local API at `http://127.0.0.1:23119/api/` needs Zotero running and "Allow other applications on
this computer to communicate with Zotero" (Settings, Advanced). `status.state`: `ready`,
`notRunning`, `notAllowed` (403), `unsupported` (no local API: before Zotero 7), `error`.

My Library is `user`, a group `group:<id>`. Search matches title, creators and year
(Zotero's default quick search). Notes and attachments are left out.

Citation keys, in this order: the item's `citationKey`, a `Citation Key:` line in Extra (Better
BibTeX's fixed keys), Better BibTeX's JSON-RPC `item.citationkey` (My Library only), then the key of
Zotero's own export. Better BibTeX is optional. A key already used in the project gets a letter.

## Link between entry and item

```bibtex
litcius-zotero = {user/AAAA1111/biblatex/0123456789abcdef}
```

library, item key, export format and a hash of the fields as written. It is a field of the entry
rather than a side file because it then moves with the entry through renames, merges, other `.bib`
tools and GitHub sync; BibTeX and biblatex ignore unknown fields. It holds no user name or path, and
`file`, `local-url` and values naming local files are dropped.

- Adding reuses an entry with the same item, else the same DOI, else the same citation key and title.
  A reused entry is not changed.
- Refresh: unchanged in Zotero is `current`, whatever the author did. Changed in Zotero is `updated`
  if the entry still matches its hash, else `conflict`, which is replaced only if the author says so.
  Comments inside a replaced entry are lost. An item no longer found is `missing`.

## Security

Only loopback port 23119 is contacted, without proxy or redirects, with a 10 s timeout and 8 MiB per
answer; the webview gets no network permission. Nothing is written to Zotero or sent elsewhere.
Each entry is parsed and written again from its fields, so `@preamble`, `@string` and extra entries
do not get through. Fields with `^^` or commands that define, read, write or load are refused; other
unusual commands are kept and reported. The unusual-command list is not a sandbox: an entry is LaTeX.

## Development

`litcius-devserver --mock-zotero`; control it with
`mockZoteroSet {"mode": "ready"|"off"|"denied", "betterBibtex": bool, "title": {"itemKey", "title"}}`.
Items: `AAAA1111` (My Library, key `kim2019lift`), `BBBB2222` (Korean), `CCCC3333` (group 42).

## Checked against

Endpoints, parameters, answers and the 403 for disabled access were compared with the source of Zotero
(`server_localAPI.js`, `server.js`) and Better BibTeX (`json-rpc.ts`, `cayw.ts`) on 2026-12-23. The
code has not been run against a real Zotero yet.
