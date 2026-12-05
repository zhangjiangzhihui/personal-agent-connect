import { createCipheriv, createHash, generateKeyPairSync, hkdfSync, randomBytes, randomUUID, sign } from 'node:crypto';

export function invitationID(secret) {
    return createHash('sha256').update('orzen-invite/id').update(secret).digest('base64url');
}

export function signRecord(privateKey, fields) {
    const payload = JSON.stringify(fields);
    return { payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64url') };
}

export function newInvitation(ownerKey, hostID, route) {
    const secret = randomBytes(32);
    const device = generateKeyPairSync('ed25519');
    const certificate = signRecord(ownerKey, {
        kind: 'device', deviceId: randomUUID(), name: '张晓秋 iPhone', platform: 'ios',
        key: device.publicKey.export({ format: 'jwk' }).x, issuedAt: new Date().toISOString()
    });
    const contents = JSON.stringify({
        version: 1, hostID, certificate, deviceKey: device.privateKey.export({ format: 'jwk' }).d
    });
    const nonce = randomBytes(12);
    const key = hkdfSync('sha256', secret, Buffer.alloc(0), Buffer.from('orzen-invite/key'), 32);
    const cipher = createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
    const blob = Buffer.concat([nonce, cipher.update(contents), cipher.final(), cipher.getAuthTag()]).toString('base64url');
    return {
        id: invitationID(secret), blob,
        ticket: { kind: 'personal-agent.invite', version: 1, route, hostID, secret: secret.toString('base64url') }
    };
}
