# SSH VPN

GNOME Shell extension that adds an **SSH VPN** tile to Quick Settings. It tunnels traffic with [sshuttle](https://github.com/sshuttle/sshuttle) over SSH.

## Requirements

- Ubuntu (or similar) with **GNOME Shell 45+**
- Network access for `apt` during install

## Install

```bash
git clone https://github.com/OWNER/ssh-vpn.git
cd ssh-vpn
./install.sh
```

The script installs `sshuttle` and related packages, installs the privileged helper and Polkit policy, and enables the extension. It does **not** restart your desktop.

When you are ready, log out and back in once so GNOME loads the extension (or on an X11 session: Alt+F2, type `r`, Enter).

## Preferences

Add and manage VPN profiles (no profiles are created by install):

```bash
gnome-extensions prefs ssh-vpn@local
```

Per profile:

| Field | Description |
|--------|-------------|
| Display name | Shown in Quick Settings when connected |
| User / Host / Port | SSH target (port default `22`) |
| Exclude IP | Passed to sshuttle `-x` (usually the SSH server public IP) |
| Auth | Private key path **or** password (stored in the system keyring) |

Each profile row also has **Clear old SSH information**. The VPN helper runs as root, so this removes that profile’s saved SSH host keys from root’s `known_hosts`. Use it when a server’s host key has changed and the app can no longer connect.

### Permissions

| Setting | Description |
|--------|-------------|
| Allow VPN control without password | Installs a Polkit rule so `pkexec` does not ask for your PC password for this helper. Enabling may prompt once. This does **not** store your password; it only weakens prompts for this app’s helper. |

### Connection

| Setting | Description |
|--------|-------------|
| Auto restart VPN | While connected, stop and start the VPN on a fixed interval |
| Restart every (minutes) | Interval in minutes (minimum 1, default 15) |

Set one profile as **Default**. The Quick Settings main button toggles that profile.

![SSH VPN preferences — profiles list](screenshots/prefs.png)

![Add Profile dialog](screenshots/add-profile.png)

## Quick Settings

1. Open **Quick Settings** (top-right system menu).
2. Find the **SSH VPN** tile.
3. Click the main area to connect/disconnect the default profile.
4. Click the chevron to choose another profile.

![SSH VPN tile in Quick Settings](screenshots/quick-settings.png)

![SSH VPN profile menu in Quick Settings](screenshots/profile-menu.png)

## Uninstall

```bash
./uninstall.sh
```

Removes the extension, helper, and Polkit policy. Also removes the passwordless Polkit rule file (`/etc/polkit-1/rules.d/50-ssh-vpn-passwordless.rules`) if it was installed. Leaves the `sshuttle` package installed (`sudo apt remove sshuttle` if you want that gone too).
