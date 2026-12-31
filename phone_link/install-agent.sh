#!/bin/bash
# Install (or remove) a LaunchAgent that runs phone_link/run.sh at login.
#
# Usage:
#   phone_link/install-agent.sh            install and start
#   phone_link/install-agent.sh --status   show whether it is loaded and what it serves
#   phone_link/install-agent.sh --uninstall
#
# The agent keeps two things alive: `dsh web` on 127.0.0.1:3099 and the gateway on
# 127.0.0.1:3080. Both stay on loopback; reach them from outside through the tunnel.

set -euo pipefail

label="local.phone-link"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(dirname "$here")"
state="${HOME}/.dsh-phone-link"
# The agent runs this copy, not the checkout: switching branches removes phone_link/.
agent_dir="${state}/agent"
plist="${HOME}/Library/LaunchAgents/${label}.plist"
uid="$(id -u)"

web_host="${DSH_PHONE_LINK_WEB_HOST:-127.0.0.1}"
mode="${DSH_PHONE_LINK_MODE:-ro}"
gateway="${DSH_PHONE_LINK_GATEWAY:-off}"
node_bin="/opt/homebrew/opt/node@24/bin"
tail_bin="/opt/homebrew/opt/tailscale/bin"

load_agent() {
  mkdir -p "${HOME}/Library/LaunchAgents" "$state" "$agent_dir"
  install -m 755 "${here}/run.sh" "${agent_dir}/run.sh"
  install -m 644 "${here}/gateway.mjs" "${agent_dir}/gateway.mjs"
  cat >"$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${agent_dir}/run.sh</string>
  </array>
  <key>WorkingDirectory</key><string>${repo}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${node_bin}:${tail_bin}:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>DSH_PHONE_LINK_REPO</key><string>${repo}</string>
    <key>DSH_PHONE_LINK_WEB_HOST</key><string>${web_host}</string>
    <key>DSH_PHONE_LINK_MODE</key><string>${mode}</string>
    <key>DSH_PHONE_LINK_GATEWAY</key><string>${gateway}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>StandardOutPath</key><string>${state}/agent.log</string>
  <key>StandardErrorPath</key><string>${state}/agent.err</string>
</dict>
</plist>
PLIST
  launchctl bootout "gui/${uid}/${label}" 2>/dev/null || true
  launchctl bootstrap "gui/${uid}" "$plist"
  echo "loaded ${label}; web on ${web_host}; mode ${mode}; gateway ${gateway}; logs in ${state}/agent.log"
}

case "${1:-install}" in
  --uninstall)
    launchctl bootout "gui/${uid}/${label}" 2>/dev/null || true
    rm -f "$plist"
    echo "removed ${label}"
    ;;
  --status)
    launchctl print "gui/${uid}/${label}" 2>/dev/null | sed -n '1,12p' || echo "not loaded"
    echo "---"
    # The gateway is off by default, so probing only it answered "not answering" on a healthy agent.
    web_host=""
    [ -f "$plist" ] && web_host="$(plutil -extract EnvironmentVariables.DSH_PHONE_LINK_WEB_HOST raw "$plist" 2>/dev/null || true)"
    case "$web_host" in
      ""|127.0.0.1) web_host="127.0.0.1" ;;
      lan) web_host="$(ipconfig getifaddr en0 2>/dev/null || echo 127.0.0.1)" ;;
    esac
    web_port="${WEB_PORT:-3099}"
    code="$(curl -s -o /dev/null -m 6 -w '%{http_code}' "http://${web_host}:${web_port}/?login=qr" 2>/dev/null || true)"
    echo "dsh web (${web_host}:${web_port}) /?login=qr -> ${code:-000}"
    gw="$(curl -s -o /dev/null -m 6 -w '%{http_code}' http://127.0.0.1:3080/pair 2>/dev/null || true)"
    if [ "$gw" = 200 ]; then echo "gateway /pair -> 200"; else echo "gateway off or not answering (/pair -> ${gw:-000})"; fi
    ;;
  install)
    load_agent
    ;;
  *)
    echo "usage: $0 [--status|--uninstall]" >&2
    exit 2
    ;;
esac
