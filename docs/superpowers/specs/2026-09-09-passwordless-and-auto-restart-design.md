# Passwordless helper + auto-restart VPN — Design

**Date:** 2026-09-09  
**Status:** Approved for planning  
**Project:** SSH VPN (GNOME Shell extension `ssh-vpn@local`)

## Problem

1. Connecting/disconnecting prompts for the PC admin password (Polkit/`pkexec`) on every privileged helper call (or after the keep window expires). The user wants to opt out of these prompts without typing a stored system password into the app.
2. Sometimes the VPN reports connected but traffic fails. The user wants a settings-controlled interval that **always** stops and starts the VPN while it is connected.

## Goals

- Settings toggle: allow VPN helper control without password prompts (no PC password stored in the app).
- Settings: On/Off switch + custom minutes (≥ 1) for periodic stop/start while connected.
- Persist preferences in GSettings; reuse existing connect/disconnect paths.
- Uninstall removes passwordless Polkit configuration.

## Non-goals

- Storing the user’s system/admin password in the keyring or settings.
- Health probes / “restart only when broken” (explicitly deferred; user chose fixed-interval restart).
- Changing SSH profile password handling (already in Secret Service).

## Decisions (from brainstorming)

| Topic | Choice |
|--------|--------|
| Avoid PC password prompt | Polkit rule / policy so `com.sshvpn.helper` needs no auth for active session — not stored password |
| Restart policy | Always stop then start on a fixed timer while connected |
| Interval UI | On/Off switch + custom minutes (≥ 1) |
| Failed restart | Keep trying on subsequent intervals |

## Architecture

```
prefs.js  ──GSettings──►  passwordless-helper
                      │   auto-restart-enabled
                      │   auto-restart-minutes
                      │
                      ├──► enable/disable Polkit local rule (privileged once)
                      │
toggle.js ◄── settings changed / connect state
   │
   └── GLib.timeout_add_seconds(minutes * 60)
           └── disconnect → connect(same profile)
                    └── vpnService.js → pkexec ssh-vpn-helper
```

## Feature 1: Passwordless helper

### UX

New Preferences group **Permissions**:

- Switch: **Allow VPN control without password**
- Bound to GSettings `passwordless-helper` (boolean, default `false`)
- Turning **on** may show one Polkit/admin prompt to install or activate the rule
- Turning **off** restores password prompts (`auth_admin_keep` behavior)

### Mechanism

- Keep shipping `polkit/com.sshvpn.policy` with action `com.sshvpn.helper` and exec path annotation for `/usr/local/lib/ssh-vpn/ssh-vpn-helper`.
- Add a **local Polkit rule** (preferred over rewriting the action defaults globally), e.g. under `/etc/polkit-1/rules.d/` (or distro-equivalent), that allows `com.sshvpn.helper` for the active local user when passwordless mode is enabled.
- When passwordless is disabled, remove or neutralize that rule so defaults revert to `auth_admin_keep`.
- Enabling/disabling the rule is done via a privileged path (pkexec helper subcommand or small installer script) so prefs cannot write `/etc` directly without elevation.
- Scope remains only the annotated helper binary — not general sudo.

### Install / uninstall

- `install.sh`: install policy as today; do **not** enable passwordless by default.
- `uninstall.sh`: remove policy and any passwordless local rule files installed by this project.

### Security notes

- Passwordless mode is an explicit user choice for convenience.
- Only action `com.sshvpn.helper` / the SSH VPN helper path is affected.
- Document in README that this weakens protection against local malware that can invoke the helper.

## Feature 2: Auto-restart while connected

### UX

New Preferences group **Connection**:

- Switch: **Auto restart VPN** → `auto-restart-enabled` (boolean, default `false`)
- Spin / entry: **Restart every (minutes)** → `auto-restart-minutes` (integer, minimum 1, default 15)
- Minutes control is insensitive when the switch is off

### Runtime behavior

1. Timer runs **only** while helper status reports connected **and** `auto-restart-enabled` is true.
2. Interval = `auto-restart-minutes * 60` seconds (`GLib.timeout_add_seconds`).
3. On each tick:
   - Use the active profile id (the profile used for the current connection; not necessarily default).
   - Call disconnect, then connect that same profile (reuse askpass/keyring path as today).
   - After the attempt (success or failure), if still `auto-restart-enabled` and the intended mode is “stay connected,” reschedule the next interval. Cancel the timer only if status is disconnected and the user (or a permanent failure path) left it off — i.e. a failed restart that leaves disconnected still reschedules so the next interval can retry connect.
4. Manual disconnect or extension disable: cancel the timer.
5. Manual connect (toggle or menu): if auto-restart enabled and connected, start a fresh timer.
6. Changing `auto-restart-enabled` or `auto-restart-minutes` while connected: cancel and reschedule if still applicable.
7. On restart failure: notify the user; leave UI synced to real status; **reschedule** so the next interval retries.

### Active profile tracking

- Persist in-memory on the toggle (e.g. `_activeProfileId`) when a connect succeeds.
- Write `profileId` into helper `state.json` (along with existing `profileName`) so status sync after Shell restart can restart the correct profile. If an older state file lacks `profileId`, fall back to matching `profileName`, then default profile.

## GSettings schema additions

Schema id: `org.gnome.shell.extensions.ssh-vpn`

| Key | Type | Default | Notes |
|-----|------|---------|--------|
| `passwordless-helper` | `b` | `false` | Permissions toggle |
| `auto-restart-enabled` | `b` | `false` | Connection toggle |
| `auto-restart-minutes` | `i` | `15` | Range: minimum 1 (enforce in prefs + clamp in extension) |

Existing keys `profiles-json` and `default-profile-id` unchanged.

## Components to change

| Path | Role |
|------|------|
| `extension/schemas/org.gnome.shell.extensions.ssh-vpn.gschema.xml` | New keys |
| `extension/prefs.js` | Permissions + Connection groups; toggle wiring for Polkit rule |
| `extension/toggle.js` | Timer lifecycle; active profile; restart cycle |
| `extension/vpnService.js` | Optional helper API for enable/disable passwordless rule |
| `helper/ssh-vpn-helper` | Optional subcommands for polkit rule; optional `profileId` in state |
| `polkit/` | Local rule template + existing policy |
| `install.sh` / `uninstall.sh` | Install/remove rule artifacts |
| `README.md` | Document both settings |

## Error handling

- Polkit enable failure: leave switch off / revert GSettings; notify user.
- Restart disconnect/connect errors: notify (unless cancelled); sync UI; keep retrying on interval.
- Invalid minutes (&lt; 1): clamp to 1 in extension; prefs validation prevents saving &lt; 1.

## Testing (manual)

1. Passwordless off: connect still prompts (or uses keep window) as today.
2. Passwordless on: one prompt to enable rule; subsequent connect/disconnect/status without password.
3. Passwordless off again: prompts return.
4. Uninstall removes passwordless rule.
5. Auto-restart off: no periodic restart.
6. Auto-restart on, 1 minute: while connected, VPN stops and starts ~every minute on same profile.
7. Manual disconnect cancels timer; reconnect starts timer again.
8. Change minutes while connected reschedules.
9. Kill network / force connect failure: notification appears; next interval retries.

## Out of scope follow-ups

- Connectivity health check before restart
- Systemd user timer alternative to in-extension timeout
- Per-profile auto-restart overrides
