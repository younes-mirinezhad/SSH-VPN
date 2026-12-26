import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');

const HELPER = '/usr/local/lib/ssh-vpn/ssh-vpn-helper';

function isPkexecCancelled(exitStatus, errMsg) {
    // Only treat this as a user cancellation when pkexec itself reports an
    // auth failure/dismissal (126/127) or stderr clearly indicates a
    // dismiss/cancel. Do NOT treat every non-normal-exit (e.g. killed by
    // signal) as a cancellation, since that hides real failures.
    if (exitStatus === 126 || exitStatus === 127)
        return true;
    if (/dismiss(ed)?|cancel(led)?/i.test(errMsg))
        return true;
    return false;
}

async function runPkexec(argv) {
    const proc = Gio.Subprocess.new(
        ['pkexec', HELPER, ...argv],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
    );

    const [stdout, stderr] = await proc.communicate_utf8_async(null, null);
    const exitStatus = proc.get_exit_status();
    const out = (stdout || '').trim();
    const errMsg = (stderr || out || '').trim();

    if (exitStatus === 0) {
        if (out)
            return JSON.parse(out);
        return {};
    }

    if (exitStatus === 2) {
        const err = new Error(errMsg || 'sshuttle not found');
        err.code = 'SSHUTTLE_MISSING';
        throw err;
    }

    if (isPkexecCancelled(exitStatus, errMsg)) {
        const err = new Error(errMsg || 'Authentication cancelled');
        err.code = 'CANCELLED';
        throw err;
    }

    if (exitStatus === 4) {
        const err = new Error(errMsg || 'Failed to start sshuttle');
        err.code = 'START_FAILED';
        throw err;
    }

    const err = new Error(errMsg || `Helper exited with status ${exitStatus}`);
    if (argv[0] === 'start')
        err.code = 'START_FAILED';
    throw err;
}

export async function checkSshuttleInstalled() {
    return GLib.find_program_in_path('sshuttle') !== null;
}

export async function getStatus() {
    return runPkexec(['status']);
}

export async function disconnect() {
    return runPkexec(['stop']);
}

export async function connect(profile, opts = {}) {
    const args = [
        'start',
        '--user', profile.user,
        '--host', profile.host,
        '--port', String(profile.port || 22),
        '--exclude', profile.excludeIp,
        '--profile-name', profile.name,
        '--profile-id', profile.id || '',
    ];
    if (profile.auth === 'key' && profile.keyPath)
        args.push('--key', profile.keyPath);
    if (profile.auth === 'password' && opts.askpassPath)
        args.push('--askpass', opts.askpassPath);
    return runPkexec(args);
}

export async function enablePasswordless() {
    return runPkexec(['enable-passwordless']);
}

export async function disablePasswordless() {
    return runPkexec(['disable-passwordless']);
}

export async function clearOldSshInformation(profile) {
    return runPkexec([
        'clear-host-keys',
        '--host', profile.host,
        '--port', String(profile.port || 22),
    ]);
}

function shellSingleQuoted(value) {
    return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export async function writeAskpassScript(password) {
    const runtimeDir = GLib.getenv('XDG_RUNTIME_DIR') || '/tmp';
    const name = `ssh-vpn-askpass-${GLib.uuid_string_random()}`;
    const path = GLib.build_filenamev([runtimeDir, name]);
    const script = `#!/bin/sh\nprintf '%s\\n' ${shellSingleQuoted(password)}\n`;

    const file = Gio.File.new_for_path(path);
    // PRIVATE creates the file with 0600 permissions atomically (no window
    // where the file exists world-readable), avoiding a TOCTOU race between
    // creation and a later chmod. REPLACE_DESTINATION guards against the
    // (extremely unlikely) case of a name collision.
    file.replace_contents(
        new TextEncoder().encode(script),
        null,
        false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
        null
    );

    // Widen to 0700 so the script is executable by its owner. The file was
    // already created non-world-readable above, so this follow-up chmod
    // only adds the owner-execute bit and never exposes secret contents.
    const info = Gio.FileInfo.new();
    info.set_attribute_uint32('unix::mode', 0o700);
    file.set_attributes_from_info(info, Gio.FileQueryInfoFlags.NONE, null);

    return path;
}

export function removeAskpassScript(path) {
    if (!path)
        return;
    try {
        Gio.File.new_for_path(path).delete(null);
    } catch {
        // Best-effort cleanup; script may already be gone.
    }
}
