import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { serverPlacement } from './server-placement.mjs';

test('links a recipient to this installation’s primary server and binds both host IDs', { skip: process.platform === 'win32' }, () => {
    const root = mkdtempSync(join(tmpdir(), 'personal-agent-placement-'));
    try {
        const child = join(root, 'hermes', 'recipient');
        const parentID = randomUUID();
        const childID = randomUUID();
        assert.equal(serverPlacement(child, childID), null);
        const owner = generateKeyPairSync('ed25519');
        writeFileSync(join(root, 'owner.pem'), owner.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
        mkdirSync(join(root, 'host'));
        const db = new DatabaseSync(join(root, 'host', 'host.sqlite'));
        db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
        db.prepare('INSERT INTO meta VALUES (?, ?)').run('host_id', parentID);
        db.close();
        const proof = serverPlacement(child, childID);
        assert.equal(proof.parentHostID, parentID);
        const signature = Buffer.from(proof.signature, 'base64url');
        assert.equal(verify(null, Buffer.from(`personal-agent/placement/v1\n${parentID}\n${childID}`), owner.publicKey, signature), true);
        assert.equal(verify(null, Buffer.from(`personal-agent/placement/v1\n${parentID}\n${randomUUID()}`), owner.publicKey, signature), false);
        assert.equal(serverPlacement(child, parentID), null);
    } finally { rmSync(root, { recursive: true, force: true }); }
});
