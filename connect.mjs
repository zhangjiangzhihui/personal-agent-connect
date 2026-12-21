import fs from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createConnection, createServer } from 'node:net';
import { homedir, hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import QR from 'qrcode';
import WebSocket from 'ws';
import { hasHermesContext, hermesHostEnvironment } from './hermes-recipient.mjs';
import { newInvitation, signRecord } from './invitation.mjs';
import { serverPlacement } from './server-placement.mjs';
import { defaultState, controlEndpoint, secureWindowsPath, stopChild } from './platform.mjs';

const version = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
const macOS = process.platform === 'darwin';
const windows = process.platform === 'win32';
if (!['darwin', 'linux', 'win32'].includes(process.platform)) throw new Error('支持 macOS、Linux 和 Windows。');
const hermes = process.env.PERSONAL_AGENT_HERMES_RECIPIENT
    ? JSON.parse(process.env.PERSONAL_AGENT_HERMES_RECIPIENT)
    : null;
if (!hermes && hasHermesContext(process.env)) throw new Error('Run the pairing through cli.mjs so the current Hermes can be verified.');
process.umask(0o077);
const requested = resolve(process.env.PERSONAL_AGENT_CONNECT_HOME || defaultState());
await mkdir(requested, { recursive: true, mode: 0o700 });
const state = fs.realpathSync(requested);
const directory = fs.statSync(state);
if (windows) secureWindowsPath(state, true);
else if (directory.uid !== process.getuid?.() || (directory.mode & 0o077) !== 0) {
    throw new Error('Connector state must be private to the current user (mode 700).');
}
// A relative path stays within the short Unix socket path limit on macOS.
if (macOS) process.chdir(state);
const socketPath = controlEndpoint(state);
const controlKey = privateFile('control.key', () => randomBytes(32).toString('hex'));
const logPath = join(state, 'connector.log');
const hermesProbeTimeout = 125_000;
const hermesPairTimeout = hermesProbeTimeout + 15_000;
const agentProbeTimeout = 60_000;

function privateFile(name, generate) {
    const file = join(state, name);
    if (!fs.existsSync(file)) {
        const candidate = join(state, `${name}.${randomBytes(12).toString('hex')}`);
        fs.writeFileSync(candidate, generate(), { flag: 'wx', mode: 0o600 });
        try { fs.linkSync(candidate, file); }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
        finally { fs.unlinkSync(candidate); }
    }
    const stats = fs.lstatSync(file);
    if (windows && stats.isFile()) secureWindowsPath(file);
    if (!stats.isFile() || (!windows && (stats.uid !== process.getuid?.() || (stats.mode & 0o077) !== 0))) {
        throw new Error(`Check permissions on ${name}.`);
    }
    return fs.readFileSync(file, 'utf8').trim();
}

function authorized(value) {
    return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
        && timingSafeEqual(Buffer.from(controlKey), Buffer.from(value));
}

function requestSocket(command) {
    return new Promise((resolveRequest, reject) => {
        const client = createConnection(socketPath);
        let response = '';
        client.setTimeout(['pair', 'doctor'].includes(command) ? (hermes ? hermesPairTimeout : agentProbeTimeout + 15_000) : 25_000,
            () => client.destroy(new Error('Connector did not respond.')));
        client.setEncoding('utf8');
        client.once('error', reject);
        client.once('connect', () => client.write(JSON.stringify({ controlKey, command }) + '\n'));
        client.on('data', chunk => {
            response += chunk;
            if (response.length > 16_384) client.destroy(new Error('Invalid connector response.'));
        });
        client.once('end', () => {
            try {
                const result = JSON.parse(response);
                if (!result.ok) throw new Error(result.error);
                resolveRequest(result.value);
            } catch (error) { reject(error); }
        });
    });
}

async function withHost(port, token, action) {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/v2/socket`, {
        handshakeTimeout: 5_000, maxPayload: 1_048_576, headers: { Authorization: `Bearer ${token}` }
    });
    let nextID = 0;
    try {
        await once(socket, 'open');
        return await action((method, params = {}) => new Promise((resolveCall, reject) => {
            const id = ++nextID;
            const timeout = method === 'agents.list' ? (hermes ? hermesProbeTimeout : agentProbeTimeout) : 8_000;
            const deadline = setTimeout(() => finish(new Error(`Host did not answer ${method}.`)), timeout);
            function read(data) {
                let message;
                try { message = JSON.parse(data.toString()); } catch { return; }
                if (message.id !== id) return;
                if (message.error) finish(new Error(`Host rejected ${method} (${message.error.code}).`));
                else finish(null, message.result);
            }
            function finish(error, result) {
                clearTimeout(deadline);
                socket.off('message', read);
                socket.off('error', finish);
                error ? reject(error) : resolveCall(result);
            }
            socket.on('message', read);
            socket.once('error', finish);
            socket.send(JSON.stringify({ id, method, params }), error => { if (error) finish(error); });
        }));
    } finally { socket.terminate(); }
}

function tunnelAddress(process) {
    return new Promise((resolveAddress, reject) => {
        const lines = createInterface({ input: process.stdout });
        const deadline = setTimeout(() => finish(new Error('The encrypted tunnel did not start.')), 25_000);
        function finish(error, value) {
            clearTimeout(deadline);
            lines.close();
            process.stdout.resume();
            error ? reject(error) : resolveAddress(value);
        }
        lines.once('line', line => {
            let data;
            try { data = JSON.parse(line); } catch { finish(new Error('Invalid tunnel result.')); return; }
            if (data.event !== 'serving' || !/^tc[A-Za-z0-9_-]{41,4094}$/.test(data.address)) {
                finish(new Error('Tunnel startup failed. Check the relay configuration.'));
            } else { finish(null, `tailcat://tunnel/${data.address}`); }
        });
        process.once('exit', () => finish(new Error('The encrypted tunnel stopped.')));
    });
}

function waitForHostPort(child) {
    return new Promise((resolvePort, reject) => {
        const lines = createInterface({ input: child.stdout });
        const timeout = setTimeout(failed, 20_000);
        child.once('error', failed);
        child.once('exit', failed);
        lines.on('line', line => {
            console.log(line);
            let entry;
            try { entry = JSON.parse(line); } catch { return; }
            if (entry.event === 'host.listening' && Number.isInteger(entry.port) && entry.port > 0) {
                finish();
                resolvePort(entry.port);
            }
        });
        function failed() {
            finish();
            reject(new Error('OrZen Host did not start. Check the private connector log.'));
        }
        function finish() {
            clearTimeout(timeout);
            child.off('error', failed);
            child.off('exit', failed);
            lines.close();
            child.stdout.pipe(process.stdout, { end: false });
        }
    });
}

async function serve() {
    let port = hermes ? 0 : Number(process.env.PERSONAL_AGENT_PORT || 18966);
    if (!hermes && (!Number.isInteger(port) || port < 1024 || port > 65535)) throw new Error('Invalid host port.');
    const token = privateFile('host.key', () => randomBytes(32).toString('hex'));
    const owner = createPrivateKey(privateFile('owner.pem', () => generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' })));
    const ownerPublicKey = createPublicKey(owner).export({ format: 'jwk' }).x;
    const children = [];
    let route, machine;
    let stopping = false;
    function stop() {
        if (stopping) return;
        stopping = true;
        server.close();
        for (const child of children.reverse()) stopChild(child);
    }
    async function command(name) {
        if (name === 'status') return { ready: !!machine, name: machine?.name, version };
        if (name === 'stop') { setImmediate(stop); return {}; }
        if (!machine) throw new Error('The connector is starting. Try again when it is ready.');
        return withHost(port, token, async rpc => {
            if (!['pair', 'doctor'].includes(name)) throw new Error('Unknown connector operation.');
            const { agents } = await rpc('agents.list');
            if (name === 'doctor') return { platform: process.platform, node: process.versions.node,
                agents: agents.map(agent => ({ id: agent.id, name: agent.name, available: agent.available,
                    reason: agent.reason, version: agent.version })) };
            if (hermes) {
                if (agents?.length !== 1 || agents[0].id !== 'hermes' || !agents[0].available) {
                    throw new Error('The verified Hermes ACP instance is unavailable. No pairing was created.');
                }
            } else if (!agents?.some(agent => agent.available)) {
                throw new Error('没有可用智能体。请在当前用户下运行 codex login 或 agy login；也可运行 personal-agent-connect doctor 查看检测结果。');
            }
            const { id, blob, ticket } = newInvitation(owner, machine.hostId, route);
            const { expiresAt } = await rpc('devices.invite', { id, blob });
            return { ...ticket, expiresAt };
        });
    }
    const server = createServer(client => {
        client.setTimeout(26_000, () => client.destroy());
        client.setEncoding('utf8');
        client.on('error', () => {});
        let input = '';
        const receive = async chunk => {
            input += chunk;
            if (input.length > 4096) { client.destroy(); return; }
            if (!input.endsWith('\n')) return;
            client.off('data', receive);
            try {
                const request = JSON.parse(input);
                if (!authorized(request.controlKey)) { client.destroy(); return; }
                if (['pair', 'doctor'].includes(request.command)) client.setTimeout(hermes ? hermesPairTimeout : agentProbeTimeout + 15_000);
                client.end(JSON.stringify({ ok: true, value: await command(request.command) }));
            } catch (error) { client.end(JSON.stringify({ ok: false, error: error.message })); }
        };
        client.on('data', receive);
    });
    server.listen(socketPath);
    await once(server, 'listening');
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
        const hostDirectory = process.env.PERSONAL_AGENT_RUNTIME
            ? join(process.env.PERSONAL_AGENT_RUNTIME, 'Host') : join(state, 'orzen/Host');
        const codex = macOS && ['/Applications', join(homedir(), 'Applications')]
            .flatMap(folder => ['Codex.app', 'ChatGPT.app'].map(app =>
                join(folder, app, 'Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex')))
            .find(path => fs.existsSync(path));
        const inherited = hermes ? Object.fromEntries(Object.entries(process.env)
            .filter(([key]) => !key.startsWith('ORZEN_') && !key.startsWith('HERMES_')
                && key !== 'PERSONAL_AGENT_HERMES_RECIPIENT')) : process.env;
        const host = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/main.ts'], {
            cwd: hostDirectory, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'], env: {
                ...(codex && !hermes ? { ORZEN_CODEX_PATH: codex } : {}), ...inherited,
                ...(hermes ? hermesHostEnvironment(hermes) : {}),
                ORZEN_BIND_ADDRESS: '127.0.0.1', ORZEN_PORT: String(port), ORZEN_TOKEN: token,
                ORZEN_DATA_DIR: join(state, 'host'), ORZEN_CHAT_ROOT: join(state, 'chats'),
                ORZEN_DEFAULT_CWD: hermes?.profileHome || process.env.PERSONAL_AGENT_WORKSPACE || homedir(),
                ORZEN_HOST_NAME: hermes ? `Hermes · ${hermes.profile}` : process.env.PERSONAL_AGENT_HOST_NAME || hostname(),
                ORZEN_PARENT_PID: String(process.pid)
            }
        });
        children.push(host);
        host.once('error', stop);
        host.once('exit', stop);
        port = await waitForHostPort(host);
        const args = ['serve', '--dir', join(state, 'tunnel'), '--target', `127.0.0.1:${port}`, '--exit-with-stdin'];
        if (process.env.PERSONAL_AGENT_RELAY) args.push('--relay', process.env.PERSONAL_AGENT_RELAY);
        const tunnelFile = windows ? join(process.env.PERSONAL_AGENT_RUNTIME, 'orzen-tunnel.exe') : join(state, 'orzen-tunnel');
        const tunnel = spawn(tunnelFile, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
        children.push(tunnel);
        tunnel.once('error', stop);
        tunnel.once('exit', stop);
        route = await tunnelAddress(tunnel);
        machine = await withHost(port, token, async rpc => {
            const host = await rpc('machines.state');
            const certificate = signRecord(owner, { hostId: host.hostId, name: host.name, key: host.key, issuedAt: new Date().toISOString() });
            return rpc('machines.enroll', { owner: ownerPublicKey, certificate, machines: [] });
        });
    } catch (error) { stop(); throw error; }
}

async function currentService() {
    const previousSocket = macOS ? fs.lstatSync(socketPath, { throwIfNoEntry: false }) : undefined;
    return requestSocket('status').catch(error => {
        if (!['ECONNREFUSED', 'ENOENT'].includes(error.code)) throw error;
        const current = macOS ? fs.lstatSync(socketPath, { throwIfNoEntry: false }) : undefined;
        if (error.code === 'ECONNREFUSED' && previousSocket?.isSocket() &&
            current?.ino === previousSocket.ino && current.dev === previousSocket.dev) {
            fs.unlinkSync(socketPath);
        }
        return null;
    });
}

// Only the explicit update command may interrupt a running connector. Complete
// installation first, then stop the authenticated worker for this profile only.
async function start(update = false) {
    let existing = await currentService();
    if (update) {
        if ((!hermes && !windows) || process.env.ORZEN_CONVERSATION_ID) throw new Error('Update from the original terminal outside this connector.');
        if (existing && !existing.ready) throw new Error('Connector is still starting. Try again when it is ready.');
        if (existing && existing.version !== version) {
            await requestSocket('stop');
            for (let attempt = 0; attempt < 40; attempt++) {
                await delay(250);
                existing = await currentService();
                if (!existing) break;
            }
            if (existing) throw new Error('Previous connector is still running. No second service was started.');
        }
    }
    if (!existing) {
        const log = fs.openSync(logPath, 'a', 0o600);
        try {
            const worker = spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve'], {
                detached: true, windowsHide: true, stdio: ['ignore', log, log]
            });
            await new Promise((resolveSpawn, reject) => { worker.once('spawn', resolveSpawn); worker.once('error', reject); });
            worker.unref();
        } finally { fs.closeSync(log); }
    }
    for (let attempt = 0; attempt < 175; attempt++) {
        const status = await requestSocket('status').catch(() => null);
        if (status?.ready) {
            if (update && status.version !== version) throw new Error('Could not confirm the new connector version.');
            if (hermes && status.version !== version) console.error('Existing Hermes worker reused. Run update --recipient=hermes when idle to activate this version.');
            console.log(`Connector ready on ${status.name}.${status.version ? ' v' + status.version : ''}`);
            return;
        }
        await delay(400);
    }
    throw new Error(`Connector did not start. Inspect ${logPath} on this server.`);
}

const command = process.argv[2];
try {
    if (command === 'serve') await serve();
    else if (command === 'start') await start();
    else if (command === 'update') await start(true);
    else if (command === 'wait') {
        while ((await requestSocket('status').catch(() => null))?.ready) await delay(5_000);
    }
    else if (command === 'status' || command === 'stop' || command === 'doctor') console.log(JSON.stringify(await requestSocket(command), null, 2));
    else if (command === 'pair') {
        const invite = await requestSocket('pair');
        const placement = hermes ? serverPlacement(state, invite.hostID) : null;
        const payload = JSON.stringify(placement ? { ...invite, placement } : invite);
        if (process.argv.includes('--text')) console.log(payload);
        else {
            const path = join(state, 'invite.png');
            const png = await QR.toBuffer(payload, { width: 512, margin: 4, errorCorrectionLevel: 'M' });
            const temporary = join(state, `invite-${randomBytes(12).toString('hex')}.png`);
            await writeFile(temporary, png, { flag: 'wx', mode: 0o600 });
            fs.renameSync(temporary, path);
            console.log(await QR.toString(payload, { type: 'terminal', small: true, errorCorrectionLevel: 'M' }));
            console.log(`Scan in 张晓秋 → 连接 → 添加 → 扫描配对二维码.\nPrivate image: ${path}\nValid once, until ${invite.expiresAt}.`);
        }
    } else throw new Error('Usage: node connect.mjs start|status|pair [--text]|stop');
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
