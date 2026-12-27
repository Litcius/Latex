#!/usr/bin/env bash
# Starts a Windows program under Wine, moved to another address as Windows does,
# and fails if it crashes, ends or shows no window. Wine has no WebView2: this
# proves that the program starts, not that its interface works.
# usage: run-windows-exe.sh PROGRAM.exe WebView2Loader.dll
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
wine=$(command -v wine64 || echo /usr/lib/wine/wine64)
work=$(mktemp -d)
trap 'env -i PATH=/usr/bin:/bin WINEPREFIX="$work/prefix" wineserver -k >/dev/null 2>&1 || true; rm -rf "$work" 2>/dev/null || true' EXIT
name=$(basename "$1")
python3 "$here/check-windows-exe.py" --move "$1" "$work/$name"
cp "$2" "$work/WebView2Loader.dll"
mkdir "$work/home"
# Only what Wine needs: some variables of a build environment break it.
env -i PATH=/usr/bin:/bin HOME="$work/home" WINEPREFIX="$work/prefix" LANG=C.UTF-8 \
  LITCIUS_NO_UPDATE_CHECK=1 work="$work" wine="$wine" name="$name" xvfb-run -a bash -c '
  WINEDEBUG=-all "$wine" wineboot -i >/dev/null 2>&1
  before=$(xdotool search --onlyvisible --name ".+" 2>/dev/null | sort || true)
  "$wine" "$work/$name" >"$work/log" 2>&1 &
  pid=$!
  for _ in $(seq 60); do
    sleep 1
    if grep -qE "Unhandled (page fault|exception)|code=c0000005|panicked at" "$work/log"; then echo "$name crashed:"; tail -40 "$work/log"; exit 1; fi
    if ! kill -0 "$pid" 2>/dev/null; then echo "$name ended by itself:"; tail -40 "$work/log"; exit 1; fi
    now=$(xdotool search --onlyvisible --name ".+" 2>/dev/null | sort || true)
    new=$(comm -13 <(echo "$before") <(echo "$now") | head -1)
    if [ -n "$new" ]; then
      sleep 5
      if kill -0 "$pid" 2>/dev/null && ! grep -qE "Unhandled (page fault|exception)" "$work/log"; then
        echo "$name started and shows a window: $(xdotool getwindowname "$new" 2>/dev/null || true)"; exit 0
      fi
      echo "$name closed after showing a window:"; tail -40 "$work/log"; exit 1
    fi
  done
  echo "$name shows no window:"; tail -40 "$work/log"; exit 1'
