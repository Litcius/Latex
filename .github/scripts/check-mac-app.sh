#!/usr/bin/env bash
# Checks a macOS disk image as a user meets it: the signature of the application
# in it, and that the application starts and shows a window.
#
#   check-mac-app.sh DMG NAME BINARY [--check-runtime]
#
# With --check-runtime (Data Analysis) the bundled worker must answer; without it
# (TeX) the application must contain no Python.
set -euo pipefail
dmg=$1 name=$2 binary=$3 runtime=${4:-}
export LITCIUS_NO_UPDATE_CHECK=1
# The real path: /var is a link, and Tauri finds no resources for a program that
# was started through one.
tmp=$(cd "$(mktemp -d)" && pwd -P)
pid=
cleanup() {
  [ -z "$pid" ] || kill -9 "$pid" 2>/dev/null || true
  hdiutil detach "$tmp/mnt" -quiet 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT
fail() { echo "::error::$name: $1"; exit 1; }

echo "== $dmg"
mkdir "$tmp/mnt"
hdiutil attach -nobrowse -readonly -mountpoint "$tmp/mnt" "$dmg" >/dev/null
[ -d "$tmp/mnt/$name.app" ] || fail 'the image does not contain the application'
app="$tmp/$name.app"
ditto "$tmp/mnt/$name.app" "$app"
exe="$app/Contents/MacOS/$binary"

echo '== signature'
seal() { codesign --verify --deep --strict --verbose=2 "$app"; }
seal || fail 'the signature does not cover the application as it is'
codesign -dv --verbose=2 "$app" 2>&1
echo '== Gatekeeper, for information: an ad-hoc signature is refused'
ditto "$app" "$tmp/quarantined.app"
xattr -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");check;" "$tmp/quarantined.app"
spctl -a -vv "$tmp/quarantined.app" 2>&1 || true

echo '== architectures'
archs=$(lipo -archs "$exe")
echo "$archs"
grep -qw "$(uname -m)" <<< "$archs" || fail 'not built for this machine'

if [ "$runtime" = --check-runtime ]; then
  echo '== bundled runtime'
  # macOS has no `timeout`.
  perl -e 'alarm 240; exec @ARGV' "$exe" --check-runtime | tee "$tmp/check.json" || fail 'the runtime check failed'
  grep -q '"source":"bundled"' "$tmp/check.json" || fail 'the bundled worker did not answer'
  seal || fail 'running the worker changed the sealed application'
else
  found=$(find "$app" -iname '*python*')
  [ -z "$found" ] || { echo "$found"; fail 'the application must not contain Python'; }
fi

echo '== start'
cat > "$tmp/window.swift" <<'SWIFT'
import CoreGraphics
import Foundation
// Owner and size of windows need no screen recording permission; titles do.
let pid = Int(CommandLine.arguments[1])!
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
for window in windows where window[kCGWindowOwnerPID as String] as? Int == pid {
    let bounds = window[kCGWindowBounds as String] as? [String: Double] ?? [:]
    let width = bounds["Width"] ?? 0, height = bounds["Height"] ?? 0
    if width >= 600 && height >= 400 {
        print("window \(Int(width))x\(Int(height))")
        exit(0)
    }
}
exit(1)
SWIFT
swiftc -o "$tmp/window" "$tmp/window.swift"
touch "$tmp/started"
"$exe" > "$tmp/app.log" 2>&1 &
pid=$!
alive() { kill -0 "$pid" 2>/dev/null || { cat "$tmp/app.log"; fail 'the application ended'; }; }
shown=
for _ in $(seq 20); do
  alive
  if "$tmp/window" "$pid"; then shown=1; break; fi
  sleep 1
done
sleep 10

# Before judging, so that a failure can be seen too.
if screencapture -x "$tmp/screen.png" &&
  sips -Z 900 -s format jpeg -s formatOptions 60 "$tmp/screen.png" --out "$tmp/screen.jpg" >/dev/null; then
  echo "-----BEGIN SCREENSHOT $binary.jpg-----"
  base64 < "$tmp/screen.jpg" | fold -w 120
  echo
  echo "-----END SCREENSHOT $binary.jpg-----"
else
  echo '::warning::no screenshot could be taken'
fi

cat "$tmp/app.log"
[ -n "$shown" ] || fail 'no window appeared within 20 seconds'
alive
reports=$(find "$HOME/Library/Logs/DiagnosticReports" -type f -newer "$tmp/started" \
  \( -name "$binary*" -o -iname 'python*' -o -name 'com.apple.WebKit*' \) 2>/dev/null || true)
[ -z "$reports" ] || { echo "$reports"; head -c 20000 "$(head -1 <<< "$reports")"; fail 'a crash was reported'; }

kill "$pid"
wait "$pid" 2>/dev/null || true
pid=
seal || fail 'running the application changed the sealed bundle'
hdiutil detach "$tmp/mnt" -quiet
echo "$name: passed"
