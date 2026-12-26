import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import { ExtensionPreferences, gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import * as profiles from './profiles.js';
import * as keyring from './keyring.js';
import * as vpn from './vpnService.js';
import { clampRestartMinutes } from './settingsUtil.js';

const AUTH_KEY = 0;
const AUTH_PASSWORD = 1;

/**
 * Pure validation for the Add/Edit Profile form. Returns an error message
 * string if invalid, or null if the fields are valid. Exported for testing.
 */
export function validateProfileFields({ name, user, host, excludeIp, portText, auth, keyPath, password, isEdit }) {
    if (!String(name ?? '').trim())
        return _('Display name is required.');
    if (!String(user ?? '').trim())
        return _('User is required.');
    if (!String(host ?? '').trim())
        return _('Host is required.');
    if (!String(excludeIp ?? '').trim())
        return _('Exclude IP is required.');

    const trimmedPort = String(portText ?? '').trim();
    const port = Number.parseInt(trimmedPort, 10);
    if (!/^\d+$/.test(trimmedPort) || port < 1 || port > 65535)
        return _('Port must be a number between 1 and 65535.');

    if (auth === 'key' && !String(keyPath ?? '').trim())
        return _('Key path is required when using key authentication.');

    if (auth === 'password' && !isEdit && !password)
        return _('Password is required when using password authentication.');

    return null;
}

export default class SshVpnPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({ title: _('SSH VPN') });

        const permGroup = new Adw.PreferencesGroup({
            title: _('Permissions'),
            description: _('Control whether starting/stopping the VPN asks for your PC password.'),
        });
        const passwordlessRow = new Adw.SwitchRow({
            title: _('Allow VPN control without password'),
            subtitle: _('Uses Polkit for this app only. Enabling may ask once.'),
        });
        passwordlessRow.set_active(settings.get_boolean('passwordless-helper'));
        let passwordlessBusy = false;
        passwordlessRow.connect('notify::active', () => {
            if (passwordlessBusy)
                return;
            const want = passwordlessRow.get_active();
            passwordlessBusy = true;
            passwordlessRow.sensitive = false;
            void (async () => {
                try {
                    if (want)
                        await vpn.enablePasswordless();
                    else
                        await vpn.disablePasswordless();
                    settings.set_boolean('passwordless-helper', want);
                } catch (e) {
                    passwordlessRow.set_active(settings.get_boolean('passwordless-helper'));
                    window.add_toast(Adw.Toast.new(
                        _('Could not update password setting: %s').format(e.message || String(e))
                    ));
                } finally {
                    passwordlessRow.sensitive = true;
                    passwordlessBusy = false;
                }
            })();
        });
        permGroup.add(passwordlessRow);
        page.add(permGroup);

        const connGroup = new Adw.PreferencesGroup({
            title: _('Connection'),
            description: _('Periodically restart the VPN while it is connected.'),
        });
        const autoRestartRow = new Adw.SwitchRow({
            title: _('Auto restart VPN'),
            subtitle: _('Stop and start on a fixed interval'),
        });
        settings.bind(
            'auto-restart-enabled',
            autoRestartRow,
            'active',
            Gio.SettingsBindFlags.DEFAULT
        );

        const minutesRow = new Adw.SpinRow({
            title: _('Restart every (minutes)'),
            adjustment: new Gtk.Adjustment({
                lower: 1,
                upper: 24 * 60,
                step_increment: 1,
                page_increment: 5,
                value: clampRestartMinutes(settings.get_int('auto-restart-minutes')),
            }),
        });
        minutesRow.set_digits(0);
        const syncMinutesSensitive = () => {
            minutesRow.sensitive = autoRestartRow.get_active();
        };
        syncMinutesSensitive();
        autoRestartRow.connect('notify::active', syncMinutesSensitive);
        minutesRow.connect('notify::value', () => {
            settings.set_int('auto-restart-minutes', clampRestartMinutes(minutesRow.get_value()));
        });
        settings.connect('changed::auto-restart-minutes', () => {
            const v = clampRestartMinutes(settings.get_int('auto-restart-minutes'));
            if (minutesRow.get_value() !== v)
                minutesRow.set_value(v);
        });

        connGroup.add(autoRestartRow);
        connGroup.add(minutesRow);
        page.add(connGroup);

        const group = new Adw.PreferencesGroup({ title: _('Profiles') });
        page.add(group);
        window.add(page);

        const addButton = new Gtk.Button({
            icon_name: 'list-add-symbolic',
            valign: Gtk.Align.CENTER,
            tooltip_text: _('Add Profile'),
        });
        group.set_header_suffix(addButton);
        addButton.connect('clicked', () => {
            this._openProfileDialog(window, settings, group, null);
        });

        this._rebuildList(window, settings, group);
    }

    _rebuildList(window, settings, group) {
        // Remove all existing rows from the group.
        for (const row of [...(this._rows || [])])
            group.remove(row);
        this._rows = [];

        const list = profiles.getProfiles(settings);
        const defaultId = profiles.getDefaultProfileId(settings);

        for (const profile of list) {
            const isDefault = profile.id === defaultId;

            const row = new Adw.ActionRow({
                title: profile.name || _('(unnamed)'),
                subtitle: `${profile.user || ''}@${profile.host || ''}${isDefault ? `  •  ${_('Default')}` : ''}`,
            });

            if (isDefault) {
                const defaultIcon = new Gtk.Image({
                    icon_name: 'starred-symbolic',
                    tooltip_text: _('Default profile'),
                });
                row.add_prefix(defaultIcon);
            } else {
                const setDefaultButton = new Gtk.Button({
                    icon_name: 'non-starred-symbolic',
                    valign: Gtk.Align.CENTER,
                    tooltip_text: _('Set as default'),
                    css_classes: ['flat'],
                });
                setDefaultButton.connect('clicked', () => {
                    profiles.setDefaultProfileId(settings, profile.id);
                    this._rebuildList(window, settings, group);
                });
                row.add_prefix(setDefaultButton);
            }

            const editButton = new Gtk.Button({
                icon_name: 'document-edit-symbolic',
                valign: Gtk.Align.CENTER,
                tooltip_text: _('Edit'),
                css_classes: ['flat'],
            });
            editButton.connect('clicked', () => {
                this._openProfileDialog(window, settings, group, profile);
            });
            row.add_suffix(editButton);

            const clearSshButton = new Gtk.Button({
                label: _('Clear old SSH information'),
                valign: Gtk.Align.CENTER,
                tooltip_text: _('Remove saved SSH host keys for this profile'),
                css_classes: ['flat'],
            });
            clearSshButton.connect('clicked', () => {
                this._confirmClearOldSsh(window, profile);
            });
            row.add_suffix(clearSshButton);

            const deleteButton = new Gtk.Button({
                icon_name: 'user-trash-symbolic',
                valign: Gtk.Align.CENTER,
                tooltip_text: _('Delete'),
                css_classes: ['flat'],
            });
            deleteButton.connect('clicked', () => {
                this._confirmDelete(window, settings, group, profile);
            });
            row.add_suffix(deleteButton);

            group.add(row);
            this._rows.push(row);
        }

        if (list.length === 0) {
            const emptyRow = new Adw.ActionRow({
                title: _('No profiles yet'),
                subtitle: _('Click + to add one'),
            });
            group.add(emptyRow);
            this._rows.push(emptyRow);
        }
    }

    _confirmClearOldSsh(window, profile) {
        const dialog = new Adw.AlertDialog({
            heading: _('Clear old SSH information?'),
            body: _('This removes saved SSH host keys for %s (%s:%s). The next VPN connection will save the server\'s current keys.').format(
                profile.name,
                profile.host,
                String(profile.port || 22)
            ),
        });
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('clear', _('Clear old SSH information'));
        dialog.set_response_appearance('clear', Adw.ResponseAppearance.DESTRUCTIVE);
        dialog.set_default_response('cancel');
        dialog.set_close_response('cancel');

        dialog.connect('response', async (_dlg, response) => {
            if (response !== 'clear')
                return;
            try {
                await vpn.clearOldSshInformation(profile);
                window.add_toast(Adw.Toast.new(
                    _('Cleared old SSH information for %s.').format(profile.name)
                ));
            } catch (e) {
                if (e.code === 'CANCELLED')
                    return;
                window.add_toast(Adw.Toast.new(
                    _('Could not clear old SSH information: %s').format(e.message || String(e))
                ));
            }
        });

        dialog.present(window);
    }

    _confirmDelete(window, settings, group, profile) {
        const dialog = new Adw.AlertDialog({
            heading: _('Delete profile?'),
            body: _('This will remove "%s" and its stored password (if any).').format(profile.name),
        });
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('delete', _('Delete'));
        dialog.set_response_appearance('delete', Adw.ResponseAppearance.DESTRUCTIVE);
        dialog.set_default_response('cancel');
        dialog.set_close_response('cancel');

        dialog.connect('response', async (_dlg, response) => {
            if (response !== 'delete')
                return;

            const list = profiles.getProfiles(settings).filter(p => p.id !== profile.id);
            profiles.saveProfiles(settings, list);

            if (profiles.getDefaultProfileId(settings) === profile.id)
                profiles.setDefaultProfileId(settings, '');

            try {
                await keyring.clearPassword(profile.id);
            } catch {
                window.add_toast(Adw.Toast.new(
                    _('Profile deleted, but failed to clear stored password.')
                ));
            }

            this._rebuildList(window, settings, group);
        });

        dialog.present(window);
    }

    _openProfileDialog(window, settings, group, existingProfile) {
        const isEdit = !!existingProfile;

        const dialog = new Adw.Dialog({
            title: isEdit ? _('Edit Profile') : _('Add Profile'),
            content_width: 420,
        });

        const toolbarView = new Adw.ToolbarView();
        const headerBar = new Adw.HeaderBar({
            show_end_title_buttons: false,
            show_start_title_buttons: false,
        });

        const cancelButton = new Gtk.Button({ label: _('Cancel') });
        cancelButton.connect('clicked', () => dialog.close());
        headerBar.pack_start(cancelButton);

        const saveButton = new Gtk.Button({
            label: _('Save'),
            css_classes: ['suggested-action'],
        });
        headerBar.pack_end(saveButton);

        toolbarView.add_top_bar(headerBar);

        const prefsPage = new Adw.PreferencesPage();
        const fieldsGroup = new Adw.PreferencesGroup();
        prefsPage.add(fieldsGroup);

        const nameRow = new Adw.EntryRow({ title: _('Display name') });
        const userRow = new Adw.EntryRow({ title: _('User') });
        const hostRow = new Adw.EntryRow({ title: _('Host') });
        const portRow = new Adw.EntryRow({ title: _('Port') });
        const excludeIpRow = new Adw.EntryRow({ title: _('Exclude IP') });

        const authModel = new Gtk.StringList({ strings: [_('Key'), _('Password')] });
        const authRow = new Adw.ComboRow({ title: _('Auth'), model: authModel });

        const keyPathRow = new Adw.EntryRow({ title: _('Key path') });
        const browseButton = new Gtk.Button({
            icon_name: 'folder-open-symbolic',
            valign: Gtk.Align.CENTER,
            tooltip_text: _('Browse…'),
            css_classes: ['flat'],
        });
        keyPathRow.add_suffix(browseButton);

        const passwordRow = new Adw.PasswordEntryRow({ title: _('Password') });

        fieldsGroup.add(nameRow);
        fieldsGroup.add(userRow);
        fieldsGroup.add(hostRow);
        fieldsGroup.add(portRow);
        fieldsGroup.add(authRow);
        fieldsGroup.add(keyPathRow);
        fieldsGroup.add(passwordRow);
        fieldsGroup.add(excludeIpRow);

        const errorLabel = new Gtk.Label({
            label: '',
            wrap: true,
            css_classes: ['error'],
            visible: false,
            margin_top: 6,
            margin_start: 12,
            margin_end: 12,
        });
        fieldsGroup.add(errorLabel);

        const updateSensitivity = () => {
            const isKey = authRow.selected === AUTH_KEY;
            keyPathRow.sensitive = isKey;
            passwordRow.sensitive = !isKey;
        };
        authRow.connect('notify::selected', updateSensitivity);

        // Populate fields for edit. Password is intentionally left blank —
        // blank on save means "keep existing password".
        if (isEdit) {
            nameRow.text = existingProfile.name || '';
            userRow.text = existingProfile.user || '';
            hostRow.text = existingProfile.host || '';
            portRow.text = String(existingProfile.port ?? 22);
            excludeIpRow.text = existingProfile.excludeIp || '';
            authRow.selected = existingProfile.auth === 'password' ? AUTH_PASSWORD : AUTH_KEY;
            keyPathRow.text = existingProfile.keyPath || '';
        } else {
            portRow.text = '22';
            authRow.selected = AUTH_KEY;
        }
        updateSensitivity();

        browseButton.connect('clicked', () => {
            const fileDialog = new Gtk.FileDialog({ title: _('Select SSH key') });
            fileDialog.open(window, null, (src, res) => {
                try {
                    const file = fileDialog.open_finish(res);
                    if (file)
                        keyPathRow.text = file.get_path() || '';
                } catch {
                    // User cancelled or error selecting file; ignore.
                }
            });
        });

        const showError = message => {
            errorLabel.label = message;
            errorLabel.visible = true;
        };
        const clearError = () => {
            errorLabel.visible = false;
            errorLabel.label = '';
        };

        const doSave = async () => {
            clearError();

            const name = nameRow.text.trim();
            const user = userRow.text.trim();
            const host = hostRow.text.trim();
            const excludeIp = excludeIpRow.text.trim();
            const portText = portRow.text.trim();
            const auth = authRow.selected === AUTH_PASSWORD ? 'password' : 'key';
            const keyPath = keyPathRow.text.trim();
            const password = passwordRow.text;

            const error = validateProfileFields({ name, user, host, excludeIp, portText, auth, keyPath, password, isEdit });
            if (error) {
                showError(error);
                return;
            }

            const port = Number.parseInt(portText, 10);
            const id = isEdit ? existingProfile.id : GLib.uuid_string_random();
            const newProfile = {
                id,
                name,
                user,
                host,
                port,
                auth,
                keyPath: auth === 'key' ? keyPath : '',
                excludeIp,
            };

            try {
                if (auth === 'password') {
                    if (password)
                        await keyring.setPassword(id, password);
                } else {
                    await keyring.clearPassword(id);
                }
            } catch {
                if (auth === 'password' && password) {
                    showError(_('Failed to save password. Profile was not saved.'));
                } else {
                    showError(_('Failed to clear stored password. Profile was not saved.'));
                }
                return;
            }

            const list = profiles.getProfiles(settings);
            if (isEdit) {
                const idx = list.findIndex(p => p.id === id);
                if (idx >= 0)
                    list[idx] = newProfile;
                else
                    list.push(newProfile);
            } else {
                list.push(newProfile);
            }
            profiles.saveProfiles(settings, list);

            this._rebuildList(window, settings, group);
            dialog.close();
        };

        saveButton.connect('clicked', () => {
            void doSave();
        });

        toolbarView.set_content(prefsPage);
        dialog.set_child(toolbarView);
        dialog.present(window);
    }
}
