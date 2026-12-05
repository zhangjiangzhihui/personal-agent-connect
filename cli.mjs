#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [command = 'pair', ...flags] = process.argv.slice(2);
const usage = 'Usage: personal-agent-connect pair [--text] | start | status | stop';
const connector = fileURLToPath(new URL('./connect.mjs', import.meta.url));

function run(program, args, stdio = 'inherit') {
    const result = spawnSync(program, args, { stdio });
    if (result.error) throw result.error;
    if (result.signal) throw new Error(`${program} was interrupted by ${result.signal}.`);
    if (result.status !== 0) process.exit(result.status ?? 1);
}

try {
    if (command === 'help' || command === '--help' || command === '-h') {
        console.log(usage);
    } else {
        const validFlags = !flags.length || (command === 'pair' && flags.length === 1 && flags[0] === '--text');
        if (!validFlags || !['pair', 'start', 'status', 'stop'].includes(command)) throw new Error(usage);
        if (process.platform !== 'darwin' && process.platform !== 'linux') {
            throw new Error('This npm entry point currently supports macOS and Linux. On Windows it can run inside WSL 2.');
        }
        if (command === 'pair' || command === 'start') {
            const setupOutput = flags.includes('--text') ? [0, 2, 2] : 'inherit';
            run('bash', [fileURLToPath(new URL('./install.sh', import.meta.url)), '--prepare-npm'], setupOutput);
            run(process.execPath, [connector, 'start'], setupOutput);
        }
        if (command !== 'start') run(process.execPath, [connector, command, ...flags]);
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
