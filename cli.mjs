#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasHermesContext, resolveHermesRecipient } from './hermes-recipient.mjs';
import { prepareWindows } from './prepare-windows.mjs';

const [command = 'pair', ...flags] = process.argv.slice(2);
const usage = 'Usage: personal-agent-connect pair [--recipient=hermes] [--text] | update [--recipient=hermes] | start | status | stop | doctor';
let connector = fileURLToPath(new URL('./connect.mjs', import.meta.url));

function run(program, args, env, stdio = 'inherit') {
    const result = spawnSync(program, args, { stdio, env });
    if (result.error) throw result.error;
    if (result.signal) throw new Error(`${program} was interrupted by ${result.signal}.`);
    if (result.status !== 0) process.exit(result.status ?? 1);
}

try {
    if (command === 'help' || command === '--help' || command === '-h') {
        console.log(usage);
    } else {
        const validFlags = command === 'update'
            ? (process.platform === 'win32' && flags.length === 0) || (flags.length === 1 && flags[0] === '--recipient=hermes')
            : !flags.length || (command === 'pair'
                && flags.every(flag => flag === '--text' || flag === '--recipient=hermes')
                && new Set(flags).size === flags.length);
        if (!validFlags || !['pair', 'start', 'status', 'stop', 'update', 'doctor'].includes(command)) throw new Error(usage);
        if (!['darwin', 'linux', 'win32'].includes(process.platform)) {
            throw new Error('支持 macOS、Linux 和 Windows。');
        }
        const env = { ...process.env };
        delete env.PERSONAL_AGENT_HERMES_RECIPIENT;
        if (flags.includes('--recipient=hermes') || hasHermesContext(env)) {
            const recipient = resolveHermesRecipient(env);
            const stateRoot = env.PERSONAL_AGENT_CONNECT_HOME
                || join(recipient.accountHome, '.local/share/personal-agent-connect');
            env.PERSONAL_AGENT_CONNECT_HOME = join(stateRoot, 'hermes', recipient.identity);
            env.PERSONAL_AGENT_HERMES_RECIPIENT = JSON.stringify(recipient);
        }
        if (command === 'update') {
            if (env.ORZEN_CONVERSATION_ID) throw new Error('Use the original Hermes terminal outside this connector to update it.');
            const { defaultState } = await import('./platform.mjs');
            const state = env.PERSONAL_AGENT_CONNECT_HOME || defaultState();
            if (!['control.key', 'owner.pem', 'host.key', 'host/host.sqlite'].every(name => existsSync(join(state, name)))) {
                throw new Error('No existing connector for this Hermes profile. Check the account and state directory.');
            }
        }
        if (process.platform === 'win32' && env.PERSONAL_AGENT_HERMES_RECIPIENT) {
            throw new Error('Windows 原生接入目前支持主机配对；Hermes 实例验证请继续使用其原有环境，不会替换成其他实例。');
        }
        if (command === 'pair' || command === 'start' || command === 'update' || command === 'doctor') {
            const setupOutput = flags.includes('--text') ? [0, 2, 2] : 'inherit';
            if (process.platform === 'win32') connector = await prepareWindows(env);
            else run('bash', [fileURLToPath(new URL('./install.sh', import.meta.url)), '--prepare-npm'], env, setupOutput);
            run(process.execPath, [connector, command === 'update' ? 'update' : 'start'], env, setupOutput);
        }
        if (command !== 'start' && command !== 'update') run(process.execPath, [connector, command, ...flags.filter(flag => flag === '--text')], env);
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
