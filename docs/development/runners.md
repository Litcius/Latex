# CI runners

Linux jobs run on the organization's self-hosted runner `server-a`, chosen by its
label, inside a container. If it is off they wait: they do not move to another
machine. To use another one, set `RUNNER_LINUX`.
There is no self-hosted Windows or macOS machine yet, so those jobs run on
GitHub-hosted ones, **only when started by hand**. Standard hosted runners are
free while the repository is public.

| Workflow       | On push and pull request | By hand                                   |
| -------------- | ------------------------ | ----------------------------------------- |
| CI, Worker     | Linux                    | "Run workflow", choose `windows`, `macos` or `both` |
| Installers     | never                    | choose `linux`, `self-hosted`, `release`, `windows`, `macos` or `all` |
| Python runtime | never                    | choose `linux`, `windows`, `macos` or `all` |

A push or pull request that changes only Markdown, `docs/` or `LICENSE` does not
start CI. Publishing a release starts "Release", which adds the files of the
finished Installers runs for the same commit. `release` is the usual choice:
Linux and Windows on `server-a`, macOS on `macos-latest`.

## macOS

The applications are signed ad hoc and not notarised, so Gatekeeper refuses them
until the user allows them. The jobs check the signature and that each
application starts with a window (`.github/scripts/check-mac-app.sh`), and print
a screenshot into the log as base64.

To add macOS files to a release that is already published:

1. Actions, Installers, "Run workflow" on the default branch: `systems` is
   `macos`, `tag` is the release's tag. It builds that tag's code with the
   workflow of the default branch.
2. When it has succeeded: Actions, Release, "Run workflow" with the same tag.

"Release" never replaces or deletes an installer that is already there. It adds
what is missing and rewrites `latest-*.json` and SHA256SUMS over all the files.
It stops if a file does not match SHA256SUMS. If it breaks off, run it again.

## Windows installers built on Linux

`self-hosted` (and `release`) builds the Linux packages and, for `x86_64-pc-windows-gnu` with
mingw-w64 and NSIS, both Windows installers, all in the container on
`server-a`. Tauri calls cross-compiling experimental. The job checks
roughly what they contain, that the programs have no relocations that crash them
on Windows, and that both start and show a window under Wine when loaded at
another address. Wine has no WebView2, so **the interface and the Python runtime
are not run** (`smokeTested: false` in its `report.json`). Install and try them on
Windows before publishing. The job uses a fixed Rust version, for the reason given
in the workflow. They are not the same binaries as the hosted
`windows` build, which uses Microsoft's compiler and tests the installation.

A release from a `self-hosted` run has no macOS images. Publishing attaches the
files only if the release is marked as a prerelease; any other release needs the
installers of all three systems.

## Variables

Set under Settings, Secrets and variables, Actions, Variables. The value is
**JSON**: a label with its quotes, or a list of labels that must all match.

| Variable         | Unset                                             |
| ---------------- | ------------------------------------------------- |
| `RUNNER_LINUX`   | `["self-hosted","Linux","server-a"]`              |
| `RUNNER_WINDOWS` | hosted `windows-latest`, and only by hand         |
| `RUNNER_MACOS`   | hosted `macos-latest`, and only by hand           |

When the organization adds a Windows or macOS runner, set its variable, for
example `["self-hosted","Windows"]`. CI and Worker then run that system on every
push.

## The Linux machine

It may also serve other things, so jobs install nothing on it. It needs only the
Actions runner, Git, and Docker usable by the runner's account.
`.github/scripts/in-docker.sh` then:

- builds `.github/ci/Dockerfile` once and keeps it in the local Docker cache (it
  is built again when the file changes and once a month; it needs 25 GB free);
- runs the job on a copy of the checked-out commit in a new container with half
  of the machine's CPUs (at least 3) and 12 GB of memory, not privileged, with no
  host folder and no Docker socket, and as a user other than root;
- keeps downloads and build output in the volume `litcius-ci-cache`, which is
  emptied when it passes 15 GB;
- gives way to the machine's other services for CPU and memory, and refuses to
  start with less than 15 GB free, after emptying its own cache;
- lets one job run at a time and removes the container afterwards, so nothing
  root-owned is left in the runner's workspace.

Docker's build cache grows with each rebuild. The script does not prune it,
since other things on the machine may use it.

The first run builds the image and takes much longer than later ones.

## Windows and macOS runners, when added

Stable Rust through rustup with `clippy`, Git, and on Windows Visual Studio Build
Tools (C++), the WebView2 runtime, PowerShell 7 and `zstd` (or administrator
rights for `choco`). Node and Python are fetched by the setup actions. Use an
account of its own without the Litcius applications: installer jobs install and
uninstall them. TeX Live is kept in the runner's tool cache, whose path must not
contain spaces. Checkout cleans the workspace for each job.

## Security rule

**Code from a fork must never run on a self-hosted machine.** Access to Docker is
as good as root on the host, and the container is a fence, not a guarantee.

The workflows skip fork pull requests. That alone is not enough: a pull request
runs its own copy of the workflow files and can remove the condition. Set all of
these in the organization:

1. Keep the runner group limited to this repository (and, if the repository ever
   becomes public, to selected workflows of `main` and tags).
2. Under Actions, General, require approval for workflows from all outside
   collaborators, and read `.github/` in a pull request before approving.
3. Keep no credentials or signing keys readable by the runner's account.

## Signing updates

The applications install an update only if it is signed with the key whose public
half is committed in `crates/shell/update-key.pub` (empty: they only link to the
download page). Once:

1. `npx tauri signer generate -w <file outside the repository>`.
2. Commit the content of `<file>.pub` as `crates/shell/update-key.pub`.
3. Save the private key and its password as the Actions secrets
   `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, keep a
   copy somewhere safe, and delete the files. A lost key means installed copies
   can never update themselves again.

Installers then signs with `.github/scripts/sign-updates.sh` (in the container, a
step apart from the build). Without the secrets it succeeds and warns. "Release"
attaches the `.sig` files and `latest-tex.json` / `latest-data-analysis.json`;
the applications offer a release only once those are there. A release refuses a
mix of signed and unsigned installers. The secrets are repository-wide: anyone
who can push a workflow can read them.

To try the updater by hand, build with `--features test-updater` (never for a
release) and set `LITCIUS_TEST_UPDATE_API` to a server on `127.0.0.1` and
`LITCIUS_TEST_UPDATE_KEY` to a throwaway public key; an `http` server also needs
`plugins.updater.dangerousInsecureTransportProtocol` in a `--config` override.
