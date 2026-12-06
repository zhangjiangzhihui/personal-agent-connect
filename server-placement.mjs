import { createPrivateKey, sign } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const hostIDFormat = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// Scope the assertion to the existing connector at the root of this local installation.
export function serverPlacement(state, childHostID) {
    if (!hostIDFormat.test(childHostID)) return null;
    const root = dirname(dirname(state));
    try {
        const keyPath = join(root, 'owner.pem');
        const keyFile = lstatSync(keyPath);
        if (!keyFile.isFile() || keyFile.uid !== process.getuid() || (keyFile.mode & 0o077) !== 0) return null;
        const db = new DatabaseSync(join(root, 'host', 'host.sqlite'), { readOnly: true });
        let parentHostID;
        try {
            parentHostID = db.prepare("SELECT value FROM meta WHERE key = 'host_id'").get()?.value;
        } finally { db.close(); }
        if (!hostIDFormat.test(parentHostID) || parentHostID === childHostID) return null;
        const owner = createPrivateKey(readFileSync(keyPath));
        if (owner.asymmetricKeyType !== 'ed25519') return null;
        const message = Buffer.from(`personal-agent/placement/v1\n${parentHostID}\n${childHostID}`);
        return { parentHostID, signature: sign(null, message, owner).toString('base64url') };
    } catch { return null; }
}
