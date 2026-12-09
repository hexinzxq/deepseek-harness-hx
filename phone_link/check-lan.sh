#!/bin/bash
# Check the phone-reachable surface of a running phone_link agent.
#
# Usage: phone_link/check-lan.sh [base-url]
#   base-url defaults to http://<Wi-Fi address>:3099
#
# Answers one question: can a phone on this network reach what pairing needs,
# and is everything that changes something still behind the owner's cookie?

set -uo pipefail

base="${1:-}"
if [ -z "$base" ]; then
  lan="$(ipconfig getifaddr en0 2>/dev/null || true)"
  [ -z "$lan" ] && { echo "check-lan: no Wi-Fi address on en0; pass a base URL" >&2; exit 2; }
  base="http://${lan}:3099"
fi

fail=0
check() {
  local path="$1" want="$2" why="$3" code
  code="$(curl -s -o /dev/null -m 6 -w '%{http_code}' "${base}${path}" 2>/dev/null || true)"
  if [ "$code" = "$want" ]; then
    printf 'ok    %-24s %s  %s\n' "$path" "$code" "$why"
  else
    printf 'FAIL  %-24s %-4s (want %s)  %s\n' "$path" "${code:-000}" "$want" "$why"
    fail=1
  fi
}

# The phone needs these before it owns a cookie.
check '/?login=qr' 200 'pairing page'
check '/pairing/client.js' 200 'pairing client'
check '/manifest.webmanifest' 200 'install metadata'
# Everything else must still ask for the cookie; 401 without it is the check.
check '/' 401 'app shell is owner-only until pairing'

if [ "$fail" = 0 ]; then echo "check-lan: phone surface ok on ${base}"; else echo "check-lan: something is wrong on ${base}"; fi
exit "$fail"
