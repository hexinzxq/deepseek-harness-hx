#!/bin/bash
# Package the desktop app on this machine and leave a downloadable zip in release/.
#
# Usage: phone_link/tools/package-unsigned.sh [--from-existing]
#   default          build, prepare and package through pnpm (slow, needs network)
#   --from-existing  reuse the .app under apps/desktop/.desktop-build (fast re-sign)
#
# Two machine facts this script exists for:
# - CLT has no libc++ include directory on this install, so the native addon
#   cannot compile without CPLUS_INCLUDE_PATH.
# - The checkout lives in iCloud-synced Documents; electron-builder's ad-hoc
#   signature fails with "resource fork, Finder information, or similar
#   detritus not allowed", so the .app is signed after a copy to /tmp.

set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "${here}/../.." && pwd)"
release="${repo}/release"
existing=0
[ "${1:-}" = "--from-existing" ] && existing=1

export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:${PATH}"
sdk_cxx="$(ls -d /Library/Developer/CommandLineTools/SDKs/MacOSX*.sdk/usr/include/c++/v1 2>/dev/null | tail -1 || true)"
[ -n "$sdk_cxx" ] && export CPLUS_INCLUDE_PATH="$sdk_cxx"

if [ "$existing" = 0 ]; then
  echo "packaging arm64, unsigned (this downloads electron and builds the native addon)…"
  ( cd "$repo" && pnpm run package:desktop:mac:arm64:unsigned ) || {
    echo "package-unsigned: the build failed; re-run with --from-existing to sign the last .app" >&2
    exit 1
  }
fi

candidates=("${repo}"/apps/desktop/.desktop-build/targets/mac-arm64/unsigned-artifacts/mac-arm64/*.app)
app="${candidates[0]}"
[ -d "$app" ] || { echo "package-unsigned: no .app under unsigned-artifacts; run without --from-existing" >&2; exit 1; }

version="$(node -p "require('${repo}/package.json').version" 2>/dev/null || echo dev)"
name="$(basename "$app" .app)"
stage="$(mktemp -d /tmp/dsh-release.XXXXXX)"
trap 'rm -rf "$stage"' EXIT

echo "staging ${name}.app in ${stage}"
ditto "$app" "${stage}/${name}.app"
xattr -cr "${stage}/${name}.app"
codesign --force --deep --sign - "${stage}/${name}.app"
codesign --verify --deep --strict "${stage}/${name}.app"

# A quarantined or badly signed bundle dies before it prints Electron's version.
runtime="$("${stage}/${name}.app/Contents/MacOS/${name}" --version 2>/dev/null | tail -1)"
case "$runtime" in
  v*) echo "package-unsigned: bundle runs (Electron ${runtime})" ;;
  *) echo "package-unsigned: the built bundle did not run; not shipping it" >&2; exit 1 ;;
esac

mkdir -p "$release"
zip="${release}/${name// /-}-${version}-arm64-unsigned.zip"
rm -f "$zip"
ditto -c -k --sequesterRsrc --keepParent "${stage}/${name}.app" "$zip"
for dmg in "${repo}"/apps/desktop/.desktop-build/targets/mac-arm64/unsigned-artifacts/*.dmg; do
  [ -f "$dmg" ] && cp "$dmg" "${release}/" && echo "package-unsigned: ${release}/$(basename "$dmg")"
done
echo "package-unsigned: ${zip} ($(du -h "$zip" | cut -f1))"
