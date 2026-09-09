#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HELPER="$ROOT/helper/ssh-vpn-helper"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

export SSH_VPN_STATE_DIR="$TMP/state"
export SSH_VPN_POLKIT_RULE="$TMP/rules/50-ssh-vpn-passwordless.rules"
export SSH_VPN_POLKIT_RULE_SRC="$ROOT/polkit/50-ssh-vpn-passwordless.rules"
mkdir -p "$TMP/rules"

out="$("$HELPER" enable-passwordless)"
echo "$out" | grep -q '"passwordless":true'
test -f "$SSH_VPN_POLKIT_RULE"
grep -q 'com.sshvpn.helper' "$SSH_VPN_POLKIT_RULE"

out="$("$HELPER" disable-passwordless)"
echo "$out" | grep -q '"passwordless":false'
test ! -f "$SSH_VPN_POLKIT_RULE"

# status should include profileId key (empty when disconnected)
st="$("$HELPER" status)"
echo "$st" | grep -q '"profileId"'

echo "OK helper-passwordless"
