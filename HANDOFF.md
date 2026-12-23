# Handoff

Working branch: `claude/practical-pascal-n6iok5`. The user writes in Korean.

## How to resume

1. Read [ROADMAP.md](ROADMAP.md), then [the gap analysis](docs/specification/gap-analysis.md).
   The [master specification](docs/specification/master-specification.md) is authoritative; never edit it.
2. `git status` and `git log`. Keep uncommitted work; do not assume it is finished.
3. Checks: [docs/development](docs/development/README.md). The owner asked for light testing:
   check what you change.

## How work is organized

The coordinator owns architecture, contracts, docs, review and commits. Coding is delegated to
subagents with exclusive directory ownership.

## State (2026-12-23, HEAD `13357e0`)

- Both applications are implemented; M0-M7 in the roadmap, figure layout editing L0-L2, and the
  Supporting Information backend (M8, no screen).
- Prerelease `v0.1.0-beta.1` at `72f4419` exists without installers attached. Installers run
  `51216037862` (attempt 2, `72f4419`) succeeded for both applications on three systems; the
  Release workflow is meant to attach its files (run `51219372377` was queued).
- CI moved to the organization's Linux runner, in a container
  ([runners](docs/development/runners.md)). **It has not run there yet**: the runner had not
  picked up a job when this was written. Windows and macOS jobs run only when started by hand.
- Linux has one runner (`server-b`); it has no passwordless sudo and may serve other things, so
  nothing is installed on it. The owner said `server-a` is gone for now.

## Last known CI results (GitHub-hosted)

- `6ee06bb`: `windows-tex`, `desktop`, `e2e`, `frontend` passed; the Rust jobs failed on a lint
  in `crates/core/tests/layout.rs`, fixed in `5d21a23`.
- `72f4419`: Linux and macOS Rust, `frontend`, `e2e` passed. `desktop` failed (test harness, fixed
  since). `windows-tex` failed `a_source_changed_during_the_pass_is_stale`, a timing fault of the test,
  fixed in `a6b0ce2` but not run on Windows since. Windows Rust was cancelled.

## Next

1. First CI run on the new runner; the container setup is untried.
2. Attach the beta installers.
3. The Windows layout test above.
4. M8 screen, then M9.

## Untested

Real GitHub sign-in and sync, the keyring on Windows and macOS, macOS installers (never opened by
a person), journal classes with layout editing, everything after `72f4419` on Windows and macOS.

## Decisions to respect

See [docs/design-decisions](docs/design-decisions/README.md): one repository until the owner creates
the others; the protocol depends on no Litcius crate; GitHub is the only sync provider; the
dependency graph comes from manifests and staleness from hashes; the Python worker is a separate
offline process over stdio; AI features are left out for now.

`Litcius/Litcius` is a paper search platform. It does not overlap with this work.
