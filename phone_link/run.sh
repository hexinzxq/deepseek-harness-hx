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
# install-agent.sh copies this script out of the checkout and passes the repo explicitly.
repo="${DSH_PHONE_LINK_REPO:-$(dirname "$here")}"
state="${HOME}/.dsh-phone-link"
mkdir -p "$state"

web_port="${WEB_PORT:-3099}"
gw_port="${GW_PORT:-3080}"
web_log="${state}/web.log"

export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/opt/tailscale/bin:/opt/homebrew/bin:${PATH}"

# A restarted agent must not inherit a server still holding the port.
for port in "$web_port" "$gw_port"; do
  pids="$(lsof -ti "tcp:${port}" 2>/dev/null || true)"
  [ -n "$pids" ] && kill $pids 2>/dev/null
done
sleep 1

echo "starting dsh web (host from DSH_PHONE_LINK_WEB_HOST) on port ${web_port}"
# The web server binds one concrete address. `DSH_PHONE_LINK_WEB_HOST=lan` binds the
# Wi-Fi address so the phone can pair directly (the pairing ticket is bound to the
# authority it was created on, so a loopback ticket cannot be used from the phone).
web_host="127.0.0.1"
if [ "${DSH_PHONE_LINK_WEB_HOST:-}" = "lan" ]; then
  web_host="$(ipconfig getifaddr en0 2>/dev/null || true)"
  [ -z "$web_host" ] && { echo "phone_link: no Wi-Fi address on en0" >&2; exit 1; }
else
  [ -n "${DSH_PHONE_LINK_WEB_HOST:-}" ] && web_host="$DSH_PHONE_LINK_WEB_HOST"
fi
( cd "$repo" && exec pnpm run start:web -- --no-open --port "$web_port" --host "$web_host" >"$web_log" 2>&1 ) &
web_pid=$!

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

# Pairing and remote cookies belong to dsh itself; the gateway is only a
# read-only mirror and is off by default. `DSH_PHONE_LINK_GATEWAY=on` starts it.
if [ "${DSH_PHONE_LINK_GATEWAY:-off}" = "off" ]; then
  echo "phone  http://${web_host}:${web_port}/?login=qr"
  echo "owner  http://${web_host}:${web_port}/?token=${token}"
  wait "$web_pid"
  exit 0
fi

umask 077
printf '{"upstream":"http://%s:%s/","token":"%s"}\n' "$web_host" "$web_port" "$token" >"${state}/config.json"
echo "token written to ${state}/config.json"

echo "starting gateway on 127.0.0.1:${gw_port}"
# Loopback for the tunnel, plus the LAN address so a phone on the same Wi-Fi
# can be tested before Tailscale is authorized.
hosts=(--host 127.0.0.1)
lan="$(ipconfig getifaddr en0 2>/dev/null || true)"
[ -n "$lan" ] && hosts+=(--host "$lan")

# Until tool approvals can be answered on the phone, the gateway is read-only:
# it shows the run and forwards nothing that could change it. Set
# DSH_PHONE_LINK_MODE=rw once a real device has approved an action.
mode=(--read-only)
[ "${DSH_PHONE_LINK_MODE:-ro}" = "rw" ] && mode=()

node "$here/gateway.mjs" --config "${state}/config.json" "${hosts[@]}" --port "$gw_port" "${mode[@]}"

# Not reached: gateway.mjs runs in the foreground; Ctrl-C stops both.
