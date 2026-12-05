import { createHash } from 'node:crypto';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { userInfo } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const unverified = 'Could not verify the Hermes that received this request. Run the command directly in that Hermes conversation. No pairing was created.';

export function hasHermesContext(env) {
    return Boolean(env.HERMES_HOME || env.HERMES_SESSION_ID || env.HERMES_SESSION_PROFILE);
}

export function resolveHermesRecipient(env, accountHome = userInfo().homedir) {
    const { HERMES_HOME: home, HERMES_SESSION_ID: sessionID, HERMES_SESSION_PROFILE: reportedProfile } = env;
    if (!home || !isAbsolute(home) || !sessionID) throw new Error(unverified);

    let profile, identity, profileHome;
    try {
        const root = realpathSync(join(accountHome, '.hermes'));
        profileHome = realpathSync(home);
        profile = profileHome === root ? 'default' : profileHome.slice(root.length + '/profiles/'.length);
        const expectedHome = profile === 'default' ? root : join(root, 'profiles', profile);
        if (profileHome !== expectedHome || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(profile)
                || (reportedProfile && reportedProfile !== profile)) throw new Error(unverified);
        if (!statSync(join(profileHome, 'state.db')).isFile()) throw new Error(unverified);
        const db = new DatabaseSync(join(profileHome, 'state.db'), { readOnly: true });
        try {
            if (!db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(sessionID)) throw new Error(unverified);
        } finally { db.close(); }
        identity = createHash('sha256').update(profileHome).digest('hex');
    } catch { throw new Error(unverified); }

    const command = env.PATH?.split(delimiter).filter(isAbsolute)
        .map(directory => join(directory, 'hermes')).find(executable);
    if (!command) throw new Error('Hermes was verified, but its executable was not found in this conversation’s PATH.');
    return { accountHome, profile, profileHome, identity, command };
}

function executable(path) {
    try {
        accessSync(path, constants.X_OK);
        return statSync(path).isFile();
    } catch { return false; }
}

export function hermesHostEnvironment(recipient) {
    const { accountHome, profile, profileHome, command } = recipient;
    return {
        ORZEN_ONLY_AGENTS: 'hermes',
        ORZEN_ACP_AGENTS: JSON.stringify([{
            id: 'hermes', name: 'Hermes', command, args: ['--profile', profile, 'acp'],
            env: { HOME: accountHome, HERMES_HOME: profileHome }
        }]),
        ORZEN_ACP_AGENTS_FILE: ''
    };
}
