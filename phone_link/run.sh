#!/bin/bash
# Start dsh web on loopback, then the phone_link gateway in front of it.
#
# The launch token is generated fresh by dsh web on every start, so this script
# reads it from the startup output instead of asking for it on the command line.
#
# Usage: phone_link/run.sh [--tailnet]
#   default   gateway binds 127.0.0.1:3080 (reachable only through the tunnel)
#   --tailnet same, and prints the `tailscale serve` command for HTTPS

set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(dirname "$here")"
state="${HOME}/.dsh-phone-link"
mkdir -p "$state"

web_port="${WEB_PORT:-3099}"
gw_port="${GW_PORT:-3080}"
web_log="${state}/web.log"

export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/opt/tailscale/bin:/opt/homebrew/bin:${PATH}"

echo "starting dsh web on 127.0.0.1:${web_port}"
(cd "$repo" && pnpm run start:web -- --no-open --port "$web_port" --host 127.0.0.1 >"$web_log" 2>&1 &)

token=""
for _ in $(seq 1 60); do
  token="$(grep -o 'token=[A-Za-z0-9_-]*' "$web_log" 2>/dev/null | tail -1 | cut -d= -f2 || true)"
  [ -n "$token" ] && break
  sleep 1
done
if [ -z "$token" ]; then
  echo "dsh web did not print a token within 60s; see ${web_log}" >&2
  exit 1
fi

umask 077
printf '{"upstream":"http://127.0.0.1:%s/","token":"%s"}\n' "$web_port" "$token" >"${state}/config.json"
echo "token written to ${state}/config.json"

echo "starting gateway on 127.0.0.1:${gw_port}"
node "$here/gateway.mjs" --host 127.0.0.1 --port "$gw_port"

# Not reached: gateway.mjs runs in the foreground; Ctrl-C stops both.
