import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { prepareWindows } from '../prepare-windows.mjs';

if (process.platform !== 'win32') throw new Error('Requires native Windows');
const folder = await mkdtemp(join(tmpdir(), 'connector startup 中文 '));
const listener = createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ORZEN_')));
Object.assign(env, { PERSONAL_AGENT_CONNECT_HOME: folder, PERSONAL_AGENT_PORT: String(port),
    PERSONAL_AGENT_WORKSPACE: folder, HOME: folder, USERPROFILE: folder, ORZEN_ONLY_AGENTS: 'smoke-none' });
const run = (entry, command) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry, command], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errors = '';
    child.stdout.on('data', data => output += data);
    child.stderr.on('data', data => errors += data);
    const timer = setTimeout(() => { child.kill(); reject(new Error('Connector command timed out')); }, 180000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve(output) : reject(new Error(output + '\n' + errors)); });
});
let connector;
try {
    connector = await prepareWindows(env);
    await run(connector, 'start');
    const first = JSON.parse(await run(connector, 'status'));
    if (!first.ready || first.version !== '1.3.0') throw new Error('Worker is not ready');
    await run(connector, 'start');
    const diagnostic = JSON.parse(await run(connector, 'doctor'));
    if (diagnostic.platform !== 'win32' || diagnostic.agents.length !== 0) throw new Error('Unexpected agent isolation');
    console.log('PASS: native Windows prepare, persistent worker start, status, repeat start and doctor');
} catch (error) {
    try { console.error((await readFile(join(folder, 'connector.log'), 'utf8')).slice(-8000)); } catch {}
    throw error;
} finally {
    if (connector) await run(connector, 'stop').catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 3000));
    await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
