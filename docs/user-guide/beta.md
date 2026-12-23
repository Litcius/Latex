# Litcius TeX beta: notes for testers

[한국어](beta.ko.md) · [User guide](README.md)

Thank you for trying an early version. Expect faults. Windows is tested first.

## Before you start

- **Keep a copy of your originals.** Work on a copy of any paper you care about.
- **Install TeX first** (or when the start screen asks): [TeX Live](https://tug.org/texlive/)
  or [MiKTeX](https://miktex.org/download). latexmk also needs Perl, for example
  [Strawberry Perl](https://strawberryperl.com/). Then choose **Check again**.

## Install

Run the `…-setup.exe` file that the organiser gave you. It is **not signed**, so
Windows shows "Windows protected your PC": choose **More info**, then **Run
anyway**. Do this only for the file you got from the organiser.

**Updating** is by hand: there is no automatic update. Close the application and
run the newer setup file. Your project folders are not part of the installation.

## GitHub (optional)

Open **Settings**, choose **Sign in with GitHub**, and enter the shown code on the
GitHub page. A new project can then get a private repository, and every save is
committed and uploaded. GitHub is a second copy, not a replacement for your own.

## Trust

A project can contain commands that act on your computer. Choose **Trust** only
for projects whose authors you know.

## What to try

1. Make a project from a template, write, and compile (Ctrl+Enter).
2. Import one of your Overleaf ZIP files (a copy) and compile it.
3. Switch between Source and Visual; change text, a table, an equation.
4. Click from source to PDF (Ctrl+Alt+J), and check a failed build in **Problems**.
5. Work without a network, then reconnect and see that GitHub catches up.
6. Close the application with unsaved text and open it again.

## Known limits

- **Layout edit is experimental.** Check the source and the PDF after each change.
- Visual mode leaves what it cannot edit safely as source, and may refuse a change;
  use **Edit source** then.
- The installer is unsigned and there is no automatic update.
- Only Windows is the focus of this beta.

## Report a problem

In builds newer than `v0.1.0-beta.1`, choose **Report a problem** on the start screen or in the command palette
(Ctrl+Shift+P). Say what you did, what you expected and what happened. The report
holds versions, the last error and TeX's messages. **Nothing is sent**: read it,
remove what you do not want to share (file names can remain), then **Copy** or
**Save as file…** and send it to the organiser yourself.
