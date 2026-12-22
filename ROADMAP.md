# Roadmap

A milestone is complete only when its acceptance scenarios pass; see
[docs/testing/acceptance.md](docs/testing/acceptance.md) for evidence.

| Milestone | Scope | Status |
| --- | --- | --- |
| M0 | Architecture, contracts, scaffold, CI | In progress |
| M1 | Offline IDE: files, source editor, compile, PDF, diagnostics, ZIP import, recovery, SyncTeX | In progress |
| M2 | Table, equation and figure builders with round-trip editing | Model layer in progress |
| M3 | Git, GitHub, Google Drive, OneDrive, offline queue, conflicts, credential store | Not started |
| M4 | Visual mode on the block model | Model layer in progress |
| M5 | Bibliography, DOI, symbols, units, plots, diagrams, quality checks | Not started |
| M6 | Cross-platform testing, performance, accessibility, installers | Not started |
| M7 | Optional AI, extension permissions, research workflows | Not started |

## Needs the project owner

- License choice ([recommendation](docs/design-decisions/README.md)).
- Google Cloud and Microsoft Entra OAuth client registrations for M3.
- Code-signing certificates for Windows and macOS in M6.
