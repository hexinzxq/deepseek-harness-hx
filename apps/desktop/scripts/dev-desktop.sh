#!/bin/sh
# Start the development desktop from this checkout, isolated from the installed app.
#
# - DSH_HOME points at .desktop-dev/desk-home so the checkout never borrows the
#   host profile (whose presets this tree may not have).
# - iCloud keeps re-applying xattrs to files under Documents between ditto and
#   codesign; clear them first or the bundle is rejected with "detritus not allowed".
# - ELECTRON_RUN_AS_NODE makes Electron run as Node, which answers every
#   Electron switch with "bad option".
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
app_root=$(CDPATH= cd -- "$here/.." && pwd)
repo_root=$(CDPATH= cd -- "$app_root/../.." && pwd)

build=0
for arg in "$@"; do
  [ "$arg" = "--build" ] && build=1
done
if [ "$build" -eq 1 ]; then
  (cd "$repo_root" && pnpm run build:artifacts)
fi

clean_xattrs() {
  for dist in "$repo_root"/node_modules/.pnpm/electron@*/node_modules/electron/dist; do
    [ -d "$dist" ] && xattr -cr "$dist" 2>/dev/null || true
  done
  # The copied bundle and its stamp: a failed codesign leaves a stamp behind,
  # and the next attempt then skips signing entirely.
  for copied in "$app_root/.desktop-build/development" "$app_root/.desktop-build/development/Harness Dev.app"; do
    [ -e "$copied" ] && xattr -cr "$copied" 2>/dev/null || true
  done
}

home="$app_root/.desktop-dev/desk-home"
mkdir -p "$home"

case "$(uname -m)" in
  arm64) runtime="$app_root/.desktop-build/targets/mac-arm64/runtime/primary-runtime" ;;
  *) runtime="$app_root/.desktop-build/targets/mac-x64/runtime/primary-runtime" ;;
esac
[ -d "$runtime" ] && export DSH_DESKTOP_PRIMARY_RUNTIME_DIR="$runtime"

attempt=1
while [ "$attempt" -le 3 ]; do
  clean_xattrs
  if env -u ELECTRON_RUN_AS_NODE DSH_HOME="$home" \
    pnpm --dir "$repo_root" --filter @deepseek-ai/dsh-desktop run start; then
    exit 0
  fi
  echo "dev-desktop: launch attempt $attempt failed; clearing Finder attributes and retrying" >&2
  attempt=$((attempt + 1))
  sleep 2
done
echo "dev-desktop: the development app did not start after 3 attempts" >&2
exit 1
