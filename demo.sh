#!/usr/bin/env bash
# Starts the whole local demo: blockchain, vault, shopping agent and dashboard. Ctrl+C stops what it started.
set -euo pipefail
cd "$(dirname "$0")"
set -m # each background job gets its own process group, so its children stop with it
CHAIN=http://127.0.0.1:8545
WEB=http://localhost:3000
LOG=$(mktemp)
pids=()
cleanup() {
  for p in "${pids[@]}"; do kill -- "-$p" 2>/dev/null || true; done
  rm -f "$LOG"
}
trap cleanup EXIT
trap 'echo; exit 0' INT TERM

chain_up() {
  curl -s -m 2 -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$CHAIN" | grep '"0x7a69"' >/dev/null
}
web_up() { curl -s -m 2 "$WEB/api/health" | grep agenttrust-shop >/dev/null; }
port_used() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

# start <name> <port> <check> <command...>: reuses a copy that is already running
start() {
  local name=$1 port=$2 check=$3; shift 3
  if "$check"; then echo "✓ $name already running"; return; fi
  if port_used "$port"; then echo "Port $port is used by another program. Close it and try again (an older "npm run web" counts too)." >&2; exit 1; fi
  "$@" >"$LOG" 2>&1 </dev/null &
  pids+=($!)
  for _ in {1..60}; do
    if "$check"; then echo "✓ $name started"; return; fi
    sleep 0.5
  done
  echo "$name did not start:" >&2; tail -20 "$LOG" >&2; exit 1
}

[ -d node_modules ] || npm ci
start "Blockchain" 8545 chain_up npx hardhat node
start "Website" 3000 web_up env NETWORK=localhost PORT=3000 node scripts/server.js

while true; do
  npm run -s deploy
  echo "✓ New vault ready"
  if [ -z "${opened:-}" ]; then
    opened=1
    { xdg-open "$WEB/shop.html" || open "$WEB/shop.html"; } >/dev/null 2>&1 || true
    echo; echo "Shopping agent: $WEB/shop.html"; echo "Dashboard:      $WEB"
  else
    echo; echo "Reload the pages to show the new vault."
  fi
  read -rp "Use the shopping agent in the browser, or press Enter to run the two-wallet attack (Ctrl+C to quit) " || exit 0
  SIMULATE=1 npm run -s agent
  echo
  read -rp "Press Enter to reset and go again (Ctrl+C to quit) " || exit 0
done
