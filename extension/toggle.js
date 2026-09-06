import GObject from 'gi://GObject';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as profiles from './profiles.js';
import * as vpn from './vpnService.js';
import * as keyring from './keyring.js';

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
        this.menu.setHeader('network-vpn-symbolic', 'SSH VPN');
        this._clickedId = this.connect('clicked', () => this._onClicked());
        this._settingsChangedId = this._settings.connect('changed', () => this._rebuildMenu());
        this._rebuildMenu();
        this._syncFromHelper();
    }

    async _syncFromHelper() {
        try {
            const st = await vpn.getStatus();
            this.checked = !!st.connected;
            this.subtitle = st.connected ? (st.profileName || 'Connected') : 'Disconnected';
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

    async _connectProfile(profile) {
        let opts = {};
        try {
            if (!(await vpn.checkSshuttleInstalled())) {
                Main.notify('SSH VPN', 'Install sshuttle (sudo apt install sshuttle)');
                await this._syncFromHelper();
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
    }

    destroy() {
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
