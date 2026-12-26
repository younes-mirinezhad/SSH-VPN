#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HELPER="$ROOT/helper/ssh-vpn-helper"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

export SSH_VPN_STATE_DIR="$TMP/state"
export SSH_VPN_KNOWN_HOSTS="$TMP/known_hosts"
mkdir -p "$TMP/state"

# Two hosts: target uses both bare host and [host]:port forms; other host must stay.
cat > "$SSH_VPN_KNOWN_HOSTS" <<'EOF'
77.68.99.8 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
[77.68.99.8]:80 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
62.55.177.86 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
EOF

out="$("$HELPER" clear-host-keys --host 77.68.99.8 --port 80)"
echo "$out" | grep -q '"cleared":true'

if grep -q '77\.68\.99\.8' "$SSH_VPN_KNOWN_HOSTS"; then
  echo "target host keys were not removed" >&2
  cat "$SSH_VPN_KNOWN_HOSTS" >&2
  exit 1
fi
grep -q '62\.55\.177\.86' "$SSH_VPN_KNOWN_HOSTS"

# Missing known_hosts is success: nothing to clear.
rm -f "$SSH_VPN_KNOWN_HOSTS"
out="$("$HELPER" clear-host-keys --host 77.68.99.8 --port 80)"
echo "$out" | grep -q '"cleared":true'

# Reject unsafe host values.
if "$HELPER" clear-host-keys --host 'evil;rm' --port 80 >/dev/null 2>"$TMP/err"; then
  echo "expected unsafe host to fail" >&2
  exit 1
fi
grep -qi 'invalid host' "$TMP/err"

# Require host.
if "$HELPER" clear-host-keys --port 80 >/dev/null 2>"$TMP/err"; then
  echo "expected missing host to fail" >&2
  exit 1
fi

echo "OK helper-clear-host-keys"
