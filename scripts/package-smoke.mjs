import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { npmEntry } from '../prepare-windows.mjs';
import { stopChild } from '../platform.mjs';

const archive = resolve(process.argv[2]);
const folder = await mkdtemp(join(tmpdir(), 'connector-package-'));
let child;
try {
    const unpacked = spawnSync('tar', ['-xzf', archive, '-C', folder], { encoding: 'utf8', windowsHide: true });
    if (unpacked.status !== 0) throw new Error(unpacked.stderr || 'Cannot unpack npm artifact');
    const host = join(folder, 'package', 'runtime', 'Host');
    const installArgs = ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'];
    const installed = process.platform === 'win32'
        ? spawnSync(process.execPath, [npmEntry(), ...installArgs], { cwd: host, encoding: 'utf8', windowsHide: true })
        : spawnSync('npm', installArgs, { cwd: host, encoding: 'utf8' });
    if (installed.status !== 0) throw new Error(installed.stderr || 'Cannot install artifact dependencies');
    const token = randomBytes(32).toString('hex');
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ORZEN_')));
    Object.assign(env, { HOME: folder, USERPROFILE: folder, ORZEN_ONLY_AGENTS: 'package-smoke-none',
        ORZEN_PORT: '0', ORZEN_BIND_ADDRESS: '127.0.0.1', ORZEN_TOKEN: token,
        ORZEN_DATA_DIR: join(folder, 'data'), ORZEN_CHAT_ROOT: join(folder, 'chats'), ORZEN_DEFAULT_CWD: folder });
    child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/main.ts'],
        { cwd: host, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const port = await new Promise((resolvePort, reject) => {
        const lines = createInterface({ input: child.stdout });
        const timer = setTimeout(() => finish(new Error('Packaged Host startup timed out')), 30_000);
        function finish(error, port) { clearTimeout(timer); lines.close(); child.stdout.resume(); error ? reject(error) : resolvePort(port); }
        lines.on('line', line => {
            let entry; try { entry = JSON.parse(line); } catch { return; }
            if (entry.event === 'host.listening') finish(null, entry.port);
        });
        child.once('error', error => finish(error));
        child.once('exit', code => finish(new Error(`Packaged Host exited: ${code}`)));
    });
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    if (!health.ok) throw new Error(`Health check failed: ${health.status}`);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/v2/socket`, { headers: { Authorization: `Bearer ${token}` } });
    try {
        await once(socket, 'open');
        const result = new Promise((resolveResult, reject) => {
            const timer = setTimeout(() => reject(new Error('RPC timed out')), 10_000);
            socket.on('message', data => {
                const message = JSON.parse(data.toString());
                if (message.id !== 1) return;
                clearTimeout(timer);
                if (message.error) reject(new Error(message.error.code));
                else resolveResult(message.result);
            });
        });
        socket.send(JSON.stringify({ id: 1, method: 'agents.list', params: {} }));
        const agents = await result;
        if (!Array.isArray(agents.agents) || agents.agents.length !== 0) throw new Error('Smoke Host did not isolate agent configuration');
    } finally { socket.terminate(); }
    console.log('PASS: npm artifact extracts, locked Host dependencies install, isolated Host starts, health and authenticated RPC respond');
} finally {
    if (child && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        stopChild(child);
        await exited;
    }
    await rm(folder, { recursive: true, force: true });
}
