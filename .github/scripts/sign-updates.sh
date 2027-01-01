#!/usr/bin/env bash
# Signs the installers under the given folders for the in-application update:
# `<file>.sig` beside each. Without TAURI_SIGNING_PRIVATE_KEY nothing is signed
# and the installers are otherwise the same. The key and its password are read
# from the environment by the Tauri CLI: never pass them as arguments.
# LITCIUS_ROOT: the sources that were built, if this script is not one of them.
set -euo pipefail
if [ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  echo '::warning::No signing key: these installers are not signed for in-application updates'
  exit 0
fi
# Set, though possibly empty, so that the CLI does not ask.
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
dirs=()
for dir in "$@"; do dirs+=("$(cd "$dir" && pwd)"); done
cd "${LITCIUS_ROOT:-$(dirname "$0")/../..}"
version=$(node -p 'require("./src-tauri/tauri.conf.json").version')
find "${dirs[@]}" -type f \( -name '*.AppImage' -o -name '*.deb' -o -name '*-setup.exe' -o -name '*.app.tar.gz' \) -print0 |
  while IFS= read -r -d '' file; do
    npx --no-install tauri signer sign --app-version "$version" "$file" </dev/null >/dev/null
    test -s "$file.sig"
    echo "signed $(basename "$file")"
  done
