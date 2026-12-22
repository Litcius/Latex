# Roadmap

A milestone is complete only when its acceptance scenarios pass; see
[docs/testing/acceptance.md](docs/testing/acceptance.md) for evidence.

| Milestone | Scope | Status |
| --- | --- | --- |
| M0 | Architecture, contracts, scaffold, CI | Done |
| M1 | Offline IDE: files, source editor, compile, PDF, diagnostics, ZIP import, recovery, SyncTeX | Scenarios pass on Linux; Windows tests pending |
| M2 | Table, equation and figure builders with round-trip editing | Scenarios pass |
| M3 | [GitHub sync](docs/architecture/github-sync.md): repository creation, commit and push on save, offline queue, conflicts, credential store | Scenarios pass against a mock; real GitHub pending |
| M3b | Google Drive and OneDrive | Deferred by the owner |
| M4 | Visual mode on the block model | Scenarios pass; large documents still sluggish |
| M5 | Bibliography, DOI, symbols, units, plots, diagrams, quality checks | Bibliography, symbols, statistics and checks done; plots and diagrams in progress |
| M6 | Cross-platform testing, performance, accessibility, installers | Not started |
| M7 | Optional AI, extension permissions, research workflows | Not started |

## Needs the project owner

- License choice ([recommendation](docs/design-decisions/README.md)).
- Google Cloud and Microsoft Entra OAuth registrations, only once M3b resumes.
- Code-signing certificates for Windows and macOS in M6.
