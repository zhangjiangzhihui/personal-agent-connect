import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controlEndpoint, defaultState, secureWindowsPath, stopChild } from './platform.mjs';
import { spawn } from 'node:child_process';
import { createServer, createConnection } from 'node:net';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('Windows uses a stable named pipe instead of a Linux abstract socket', () => {
    const first = controlEndpoint('C:\\Users\\用户\\State', 'win32');
    assert.match(first, /^\\\\\.\\pipe\\personal-agent-[a-f0-9]{40}$/);
    assert.equal(first, controlEndpoint('c:\\users\\用户\\state', 'win32'));
    assert.notEqual(first, controlEndpoint('C:\\Other', 'win32'));
    assert.equal(controlEndpoint('/tmp/state', 'darwin'), './control.sock');
    assert.ok(controlEndpoint('/tmp/state', 'linux').startsWith('\0'));
});

test('Windows state uses the current user local application directory', () => {
    assert.ok(defaultState('win32', { LOCALAPPDATA: 'C:/Users/user/AppData/Local' }).includes('personal-agent-connect'));
    assert.ok(defaultState('linux').endsWith(join('.local', 'share', 'personal-agent-connect')));
});

test('stopping a background child waits for its exit', async () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', windowsHide: true });
    await once(child, 'spawn');
    const exited = once(child, 'exit');
    stopChild(child);
    await exited;
    assert.ok(child.exitCode !== null || child.signalCode !== null);
});

test('Windows private directory, private file and named-pipe round trip', { skip: process.platform !== 'win32' }, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'connector 中文 '));
    const server = createServer(client => { client.on('data', data => client.end(data)); });
    try {
        secureWindowsPath(folder, true);
        const path = join(folder, 'example.txt');
        writeFileSync(path, 'test');
        secureWindowsPath(path);
        server.listen(controlEndpoint(folder));
        await once(server, 'listening');
        const client = createConnection(controlEndpoint(folder));
        try {
            client.setTimeout(5_000, () => client.destroy(new Error('pipe timeout')));
            await once(client, 'connect');
            client.write('test-message');
            const [data] = await once(client, 'data');
            assert.equal(data.toString(), 'test-message');
        } finally { client.destroy(); }
    } finally {
        if (server.listening) await new Promise(resolve => server.close(resolve));
        rmSync(folder, { recursive: true, force: true });
    }
});
