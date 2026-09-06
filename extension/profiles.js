export function getProfiles(settings) {
    try {
        const raw = settings.get_string('profiles-json');
        const list = JSON.parse(raw || '[]');
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

export function saveProfiles(settings, profiles) {
    settings.set_string('profiles-json', JSON.stringify(profiles));
}

export function getDefaultProfileId(settings) {
    return settings.get_string('default-profile-id') || '';
}

export function setDefaultProfileId(settings, id) {
    settings.set_string('default-profile-id', id || '');
}

export function getDefaultProfile(settings) {
    const id = getDefaultProfileId(settings);
    return getProfiles(settings).find(p => p.id === id) || null;
}

export function getProfileById(settings, id) {
    return getProfiles(settings).find(p => p.id === id) || null;
}
