# Install

[한국어](install.ko.md) · [Litcius TeX guide](README.md) · [Data Analysis guide](data-analysis.md)

There are two applications and **they install separately**. Take only the one you
need. Installers are on the
[Releases page](https://github.com/litcius/latex/releases). Written for
0.2.4-beta.1.

| System | Litcius TeX | Litcius Data Analysis |
| --- | --- | --- |
| Windows | `Litcius.TeX…-setup.exe` | `Litcius.Data.Analysis_…-setup.exe` |
| Linux | `.deb` or `.AppImage` | `.deb` or `.AppImage` |
| macOS (Apple silicon) | `Litcius.TeX_…_aarch64.dmg` | `Litcius.Data.Analysis_…_aarch64.dmg` |
| Also needed | A TeX distribution (below) | Nothing: Python and the libraries are included. |

On macOS, open the `.dmg`, move the application to **Applications** and start it
there. There is no file for Intel Macs.

`SHA256SUMS` lets you check that a download is complete. 0.1.0-beta.1 does not have
the newer features of 0.2.0, such as Zotero.

## TeX (Litcius TeX only)

Litcius TeX makes PDFs with the TeX installed on your computer. Install it first.

- **Windows**: [TeX Live](https://tug.org/texlive/) or
  [MiKTeX](https://miktex.org/download). latexmk also needs Perl, for example
  [Strawberry Perl](https://strawberryperl.com/).
- **Linux**: `sudo apt install texlive-full latexmk`, or your distribution's TeX
  Live.
- **macOS**: MacTeX, or `brew install --cask mactex-no-gui`.

If TeX is not found, the start screen says so. Install it and choose **Check
again**; restart only if you installed it in an unusual folder. **Check TeX
installation** shows what was found.

## The warning for unsigned installers

The installers are **unsigned**, so your system warns you. Do this only for a file
you took from the project.

- **Windows**: in "Windows protected your PC", choose **More info**, then **Run
  anyway**.
- **macOS**: the applications are not notarised by Apple. If the first start is refused, choose **Open Anyway**
  under **System Settings > Privacy & Security**.

The 0.2.0 Windows installer was built on Linux and has not been run on Windows. The
new features were tested on Linux only. If it fails, go back to 0.1.0-beta.1.

The macOS applications are built on a Mac of GitHub, where an automatic check saw
them start and show their first screen (0.2.4-beta.1). Nothing else was tested on a
Mac.

## Updating

Both applications look for a newer release when they start, at most once a day,
and show a line at the top. **Settings** (Data Analysis: the start screen) turns
this off and has **Check now**. The check asks `api.github.com` for the list of
releases; nothing about you or your work is sent, though GitHub sees your IP
address as for any web page.

- **Update now** downloads the installer from the release, checks that it is
  signed with the project's key, saves your work, installs and restarts. Nothing
  is downloaded before you press it. It does not install while a build,
  synchronisation or calculation is running or something cannot be saved.
  Windows runs the installer; an AppImage replaces its own file; a `.deb` asks
  for an administrator's password.
- Where that is not possible (no signing key yet, an AppImage in a folder you
  cannot write to) only **Open download page** is offered: close the application
  and run the new installer. Versions up to 0.2.0-beta.1 are always updated this
  way.

Project and workspace folders are not touched.

The interfaces are in English or Korean.

## Build it yourself

See [Build from source](../../README.md#build-from-source).
