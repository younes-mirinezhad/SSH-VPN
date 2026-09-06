import Secret from 'gi://Secret';

const SCHEMA = Secret.Schema.new('com.sshvpn.Password', Secret.SchemaFlags.NONE, {
    'profile-id': Secret.SchemaAttributeType.STRING,
});

export async function setPassword(profileId, password) {
    Secret.password_store_sync(
        SCHEMA,
        { 'profile-id': profileId },
        Secret.COLLECTION_DEFAULT,
        `SSH VPN ${profileId}`,
        password,
        null
    );
}

export async function getPassword(profileId) {
    return Secret.password_lookup_sync(SCHEMA, { 'profile-id': profileId }, null);
}

export async function clearPassword(profileId) {
    Secret.password_clear_sync(SCHEMA, { 'profile-id': profileId }, null);
}
