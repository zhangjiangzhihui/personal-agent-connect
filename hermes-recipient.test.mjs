import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { hasHermesContext, hermesHostEnvironment, resolveHermesRecipient } from './hermes-recipient.mjs';

test('binds distinct profiles and rejects mismatched or missing conversation identity', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'personal-agent-recipient-')));
    try {
        const bin = join(home, 'bin');
        mkdirSync(bin);
        writeFileSync(join(bin, 'hermes'), '#!/bin/sh\n', { mode: 0o700 });
        const hermesHome = join(home, '.hermes');
        const firstHome = join(hermesHome, 'profiles', 'feishu2');
        const secondHome = join(hermesHome, 'profiles', 'word-agent');
        for (const [profileHome, session] of [[hermesHome, 'main'], [firstHome, 'abc'], [secondHome, 'xyz']]) {
            mkdirSync(profileHome, { recursive: true });
            const db = new DatabaseSync(join(profileHome, 'state.db'));
            db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY)');
            db.prepare('INSERT INTO sessions (id) VALUES (?)').run(session);
            db.close();
        }
        const firstEnv = { PATH: bin, HERMES_HOME: firstHome, HERMES_SESSION_ID: 'abc', HERMES_SESSION_PROFILE: 'feishu2' };
        const first = resolveHermesRecipient(firstEnv, home);
        const second = resolveHermesRecipient({ PATH: bin, HERMES_HOME: secondHome, HERMES_SESSION_ID: 'xyz' }, home);
        const main = resolveHermesRecipient({ PATH: bin, HERMES_HOME: hermesHome, HERMES_SESSION_ID: 'main' }, home);
        assert.notEqual(first.identity, second.identity);
        assert.notEqual(first.identity, main.identity);
        assert.equal(first.identity, resolveHermesRecipient(firstEnv, home).identity);
        assert.deepEqual(JSON.parse(hermesHostEnvironment(first).ORZEN_ACP_AGENTS), [{
            id: 'hermes', name: 'Hermes', command: join(bin, 'hermes'), args: ['--profile', 'feishu2', 'acp'],
            env: { HOME: home, HERMES_HOME: firstHome }
        }]);
        assert.equal(hermesHostEnvironment(first).ORZEN_ONLY_AGENTS, 'hermes');
        assert.equal(main.profile, 'default');
        assert.equal(second.profile, 'word-agent');
        assert.equal(hasHermesContext({}), false);
        assert.equal(hasHermesContext({ HERMES_SESSION_ID: 'abc' }), true);
        for (const change of [{ HERMES_SESSION_ID: '' }, { HERMES_SESSION_PROFILE: 'word-agent' },
            { HERMES_HOME: hermesHome }, { HERMES_HOME: secondHome, HERMES_SESSION_PROFILE: '' }]) {
            assert.throws(() => resolveHermesRecipient({ ...firstEnv, ...change }, home), /No pairing was created/);
        }
    } finally { rmSync(home, { recursive: true, force: true }); }
});
