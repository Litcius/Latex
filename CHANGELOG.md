# Changelog

## Unreleased

After `v0.1.0-beta.1`. Not tested on Windows or macOS.

### Added

- Move figures within a file by dragging in the PDF.
- Supporting Information generator (backend only; no screen yet).
- Data Analysis: tables over 2,000,000 cells after asking (up to 10,000,000);
  scatter plots can be drawn as density.
- Start screen says when TeX is missing; problem report you send yourself.
- Beta tester guide.

### Changed

- License: GPL-3.0; templates MIT.
- CI runs on the organization's own Linux runner (not yet run there).

### Fixed

- Visual mode keeps LaTeX comments and claim markers in place when formatting text.

## 0.1.0-beta.1 (2026-12-23, `72f4419`)

First prerelease, for private testing. Installers are unsigned.

- Litcius TeX: LaTeX projects, source and visual editing, table, equation, figure,
  plot and diagram builders, compile and PDF preview with SyncTeX, bibliography,
  snapshots and recovery, ZIP import and export, GitHub save and sync, figure
  resizing and options in the PDF.
- Litcius Data Analysis: import, pipelines, statistics, fits, tests, plots,
  publishing to a research workspace, regeneration, impact and claims.
