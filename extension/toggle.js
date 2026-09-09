import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as profiles from './profiles.js';
import * as vpn from './vpnService.js';
import * as keyring from './keyring.js';
import { restartIntervalSeconds } from './settingsUtil.js';

export const SshVpnToggle = GObject.registerClass(
class SshVpnToggle extends QuickSettings.QuickMenuToggle {
    _init(extension) {
        super._init({
            title: 'SSH VPN',
            subtitle: 'Disconnected',
            iconName: 'network-vpn-symbolic',
            toggleMode: true,
        });
        this._extension = extension;
        this._settings = extension.getSettings();
        this._activeProfileId = null;
        this._restartTimeoutId = 0;
        this._restartInProgress = false;
        this._generation = 0;
        this.menu.setHeader('network-vpn-symbolic', 'SSH VPN');
        this._clickedId = this.connect('clicked', () => this._onClicked());
        this._settingsChangedId = this._settings.connect('changed', (_s, key) => {
            if (key === 'auto-restart-enabled' || key === 'auto-restart-minutes')
                this._syncRestartTimer();
            this._rebuildMenu();
        });
        this._rebuildMenu();
        this._syncFromHelper();
    }

    _clearRestartTimer() {
        if (this._restartTimeoutId) {
            GLib.source_remove(this._restartTimeoutId);
            this._restartTimeoutId = 0;
        }
    }

    _syncRestartTimer() {
        this._clearRestartTimer();
        const enabled = this._settings.get_boolean('auto-restart-enabled');
        if (!enabled || !this._activeProfileId)
            return;
        if (this._restartInProgress)
            return;

        const seconds = restartIntervalSeconds(this._settings.get_int('auto-restart-minutes'));
        this._restartTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._restartTimeoutId = 0;
            void this._autoRestartOnce();
            return GLib.SOURCE_REMOVE;
        });
    }

    async _autoRestartOnce() {
        if (this._restartInProgress || !this._activeProfileId)
            return;
        if (!this._settings.get_boolean('auto-restart-enabled'))
            return;

        const profile = profiles.getProfileById(this._settings, this._activeProfileId);
        if (!profile) {
            Main.notify('SSH VPN', 'Auto restart stopped: profile missing');
            this._activeProfileId = null;
            this._clearRestartTimer();
            return;
        }

        const gen = this._generation;
        this._restartInProgress = true;
        try {
            try {
                await vpn.disconnect();
            } catch (e) {
                if (e.code !== 'CANCELLED')
                    Main.notify('SSH VPN', e.message || String(e));
            }
            if (gen !== this._generation)
                return;
            await this._connectProfile(profile, { fromAutoRestart: true, generation: gen });
        } finally {
            this._restartInProgress = false;
            if (gen === this._generation && this._activeProfileId && this._settings.get_boolean('auto-restart-enabled'))
                this._syncRestartTimer();
        }
    }

    async _syncFromHelper() {
        try {
            const st = await vpn.getStatus();
            this.checked = !!st.connected;
            this.subtitle = st.connected ? (st.profileName || 'Connected') : 'Disconnected';
            if (st.connected) {
                this._activeProfileId = st.profileId
                    || (profiles.getProfiles(this._settings).find(p => p.name === st.profileName) || {}).id
                    || profiles.getDefaultProfileId(this._settings)
                    || null;
                this._syncRestartTimer();
            }
        } catch {
            this.checked = false;
            this.subtitle = 'Disconnected';
        }
    }

    async _onClicked() {
        if (this.checked) {
            const profile = profiles.getDefaultProfile(this._settings);
            if (!profile) {
                Main.notify('SSH VPN', 'No default profile. Open Settings to add one.');
                this.checked = false;
                return;
            }
            await this._connectProfile(profile);
        } else {
            this._generation++;
            this._activeProfileId = null;
            this._clearRestartTimer();
            try {
                await vpn.disconnect();
            } catch (e) {
                if (e.code !== 'CANCELLED')
                    Main.notify('SSH VPN', e.message || String(e));
            }
            await this._syncFromHelper();
        }
    }

    _rebuildMenu() {
        this.menu.removeAll();
        for (const p of profiles.getProfiles(this._settings)) {
            const item = new PopupMenu.PopupMenuItem(p.name);
            item.connect('activate', () => this._connectProfile(p));
            this.menu.addMenuItem(item);
        }
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const settingsItem = new PopupMenu.PopupMenuItem('Settings…');
        settingsItem.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(settingsItem);
    }

    _afterConnectAttempt(profile, options = {}) {
        if (options.fromAutoRestart && options.generation !== undefined && options.generation !== this._generation)
            return;
        if (this.checked)
            this._activeProfileId = profile.id;
        else if (!options.fromAutoRestart)
            this._activeProfileId = null;
        if (!options.fromAutoRestart)
            this._syncRestartTimer();
    }

    async _connectProfile(profile, options = {}) {
        if (!options.fromAutoRestart) {
            this._generation++;
            this._clearRestartTimer();
        }

        let opts = {};
        try {
            if (!(await vpn.checkSshuttleInstalled())) {
                Main.notify('SSH VPN', 'Install sshuttle (sudo apt install sshuttle)');
                await this._syncFromHelper();
                this._afterConnectAttempt(profile, options);
                return;
            }
            const st = await vpn.getStatus();
            if (st.connected)
                await vpn.disconnect();

            if (profile.auth === 'password') {
                const password = await keyring.getPassword(profile.id);
                if (!password) {
                    Main.notify('SSH VPN', 'No password in keyring for this profile');
                    await this._syncFromHelper();
                    this._afterConnectAttempt(profile, options);
                    return;
                }
                opts.askpassPath = await vpn.writeAskpassScript(password);
            }
            try {
                await vpn.connect(profile, opts);
            } finally {
                if (opts.askpassPath)
                    vpn.removeAskpassScript(opts.askpassPath);
            }
        } catch (e) {
            if (e.code !== 'CANCELLED')
                Main.notify('SSH VPN', e.message || String(e));
        }
        await this._syncFromHelper();
        this._afterConnectAttempt(profile, options);
    }

    destroy() {
        this._generation++;
        this._clearRestartTimer();
        if (this._clickedId) {
            this.disconnect(this._clickedId);
            this._clickedId = null;
        }
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = null;
        }
        super.destroy();
    }
});
