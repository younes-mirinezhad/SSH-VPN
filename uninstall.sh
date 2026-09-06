#!/usr/bin/env bash
set -euo pipefail
UUID="ssh-vpn@local"
EXT_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}"
HELPER="/usr/local/lib/ssh-vpn/ssh-vpn-helper"
POLKIT="/usr/share/polkit-1/actions/com.sshvpn.policy"

if [[ -x "$HELPER" ]]; then
  sudo "$HELPER" stop 2>/dev/null || pkexec "$HELPER" stop 2>/dev/null || true
fi

gnome-extensions disable "$UUID" 2>/dev/null || true

rm -rf "$EXT_DIR"

sudo rm -f "$POLKIT" "$HELPER"
sudo rmdir /usr/local/lib/ssh-vpn 2>/dev/null || true

echo "Uninstalled SSH VPN extension, helper, and polkit policy."
echo "Note: sshuttle was left installed (remove with: sudo apt remove sshuttle)"
