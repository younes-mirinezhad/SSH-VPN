#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
UUID="ssh-vpn@local"
EXT_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}"

ver="$(gnome-shell --version | awk '{print $3}' | cut -d. -f1)"
if [[ "${ver:-0}" -lt 45 ]]; then
  echo "GNOME Shell 45+ required (found major=${ver:-unknown})" >&2
  exit 1
fi

sudo apt-get update
# policykit-1 was replaced by polkitd + pkexec on newer Ubuntu (e.g. Resolute)
sudo apt-get install -y sshuttle python3 libsecret-1-0 polkitd pkexec

sudo install -d /usr/local/lib/ssh-vpn
sudo install -m 755 "$ROOT/helper/ssh-vpn-helper" /usr/local/lib/ssh-vpn/ssh-vpn-helper
sudo install -m 644 "$ROOT/polkit/50-ssh-vpn-passwordless.rules" /usr/local/lib/ssh-vpn/50-ssh-vpn-passwordless.rules
sudo install -m 644 "$ROOT/polkit/com.sshvpn.policy" /usr/share/polkit-1/actions/com.sshvpn.policy

rm -rf "$EXT_DIR"
mkdir -p "$EXT_DIR"
cp -a "$ROOT/extension/." "$EXT_DIR/"
glib-compile-schemas "$EXT_DIR/schemas"

gnome-extensions enable "$UUID" || true

echo "Installed. Files are in place; GNOME must reload before the tile appears."
echo "Log out and log back in when convenient"
echo "Add VPN profiles, then use the SSH VPN tile in Quick Settings."
