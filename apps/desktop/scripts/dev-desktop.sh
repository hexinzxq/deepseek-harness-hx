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

# A dev app left from an earlier session keeps the inspector ports bound, and the
# new start then fails with "address already in use" before doing anything.
# Only this checkout's bundle is stopped; any other holder is reported, never killed.
for port in 9229 9222 9230; do
  for pid in $(lsof -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null || true); do
    command=$(ps -o command= -p "$pid" 2>/dev/null || true)
    case "$command" in
      *"$app_root/.desktop-build/development/Harness Dev.app"*)
        echo "dev-desktop: stopping the previous dev app (pid $pid) on port $port" >&2
        kill "$pid" 2>/dev/null || true ;;
      *)
        echo "dev-desktop: port $port is held by another process: $command" >&2
        exit 1 ;;
    esac
  done
done
tries=0
while [ "$tries" -lt 10 ] && lsof -ti tcp:9229 -sTCP:LISTEN >/dev/null 2>&1; do
  sleep 1
  tries=$((tries + 1))
done

# --stop ends every process of this checkout's dev bundle (main app, its helpers
# and the desktop host it spawned) and exits. Nothing outside this checkout matches.
if [ "${1:-}" = "--stop" ]; then
  mkdir -p "$app_root/.desktop-dev"
  : >"$app_root/.desktop-dev/stop-requested"
  # dev.ts belongs to the launcher and outlives Electron; stop it too, or the
  # retry loop below starts the app again.
  for pid in $(pgrep -f "scripts/dev.ts" 2>/dev/null || true); do
    cwd=$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | tail -1 | cut -c2-)
    case "$cwd" in
      "$repo_root"|"$repo_root"/*|"$app_root"|"$app_root"/*) kill "$pid" 2>/dev/null || true ;;
    esac
  done
  pids=$(pgrep -f "$app_root/.desktop-build/development/Harness Dev.app" 2>/dev/null || true)
  if [ -z "$pids" ]; then
    echo "dev-desktop: no dev app is running"
    exit 0
  fi
  echo "dev-desktop: stopping the dev app ($(echo "$pids" | wc -l | tr -d ' ') processes)" >&2
  kill $pids 2>/dev/null || true
  sleep 1
  pids=$(pgrep -f "$app_root/.desktop-build/development/Harness Dev.app" 2>/dev/null || true)
  [ -n "$pids" ] && kill -9 $pids 2>/dev/null || true
  exit 0
fi

rm -f "$app_root/.desktop-dev/stop-requested"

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
  if [ -f "$app_root/.desktop-dev/stop-requested" ]; then
    rm -f "$app_root/.desktop-dev/stop-requested"
    echo "dev-desktop: stopped by --stop" >&2
    exit 0
  fi
  echo "dev-desktop: launch attempt $attempt failed; clearing Finder attributes and retrying" >&2
  attempt=$((attempt + 1))
  sleep 2
done
echo "dev-desktop: the development app did not start after 3 attempts" >&2
exit 1
