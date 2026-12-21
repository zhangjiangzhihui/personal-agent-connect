import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { nativeCommand } from '../src/contracts/native-command.ts';
import { findProgram } from '../src/agents/program.ts';
import { loginEnvironment } from '../src/agents/login-environment.ts';
import { antigravitySignedIn } from '../src/agents/acp/antigravity.ts';

test('npm Windows wrappers run through Node preserving prompts as literal arguments', () => {
  const folder = mkdtempSync(join(tmpdir(), 'native 中文 '));
  try {
    const script = join(folder, 'node_modules', 'sample', 'cli.js');
    mkdirSync(join(folder, 'node_modules', 'sample'), { recursive: true });
    writeFileSync(script, 'console.log(JSON.stringify(process.argv.slice(2)))');
    const wrapper = join(folder, 'sample.cmd');
    writeFileSync(wrapper, '@ECHO off\r\n"%dp0%\\node.exe" "%dp0%\\node_modules\\sample\\cli.js" %*');
    const args = ['first line\nsecond line', '中文 路径', '& whoami', '"quoted"', '%PATH%'];
    const launch = nativeCommand(wrapper, args, 'win32');
    assert.equal(launch.command, process.execPath);
    assert.deepEqual(JSON.parse(execFileSync(launch.command, launch.args, { encoding: 'utf8' })), args);
    writeFileSync(wrapper, '@echo off\r\ncmd /c something %*');
    assert.throws(() => nativeCommand(wrapper, args, 'win32'), /npm CLI/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('native executables and POSIX commands do not go through a shell', () => {
  assert.deepEqual(nativeCommand('C:\\Tools\\codex.exe', ['a&b'], 'win32'), { command: 'C:\\Tools\\codex.exe', args: ['a&b'] });
  assert.deepEqual(nativeCommand('/usr/bin/codex', ['a&b'], 'linux'), { command: '/usr/bin/codex', args: ['a&b'] });
});

test('Antigravity login follows official exit status without reading credentials', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'agy-login-'));
  try {
    const script = join(folder, 'status.cjs');
    writeFileSync(script, `#!${process.execPath}\nif(process.env.FAKE_STATUS==='unsupported') { console.error('unknown option --status'); process.exit(2); } process.exit(Number(process.env.FAKE_STATUS));`);
    chmodSync(script, 0o700);
    const command = process.platform === 'win32' ? join(folder, 'agy.cmd') : script;
    if (process.platform === 'win32') writeFileSync(command, '@ECHO off\r\n"%dp0%\\node.exe" "%dp0%\\status.cjs" %*');
    const env = { ...process.env, HOME: folder, USERPROFILE: folder };
    assert.equal(await antigravitySignedIn(command, { ...env, FAKE_STATUS: '0' }), true);
    assert.equal(await antigravitySignedIn(command, { ...env, FAKE_STATUS: '1' }), false);
    assert.equal(await antigravitySignedIn(command, { ...env, FAKE_STATUS: '2' }), null);
    assert.equal(await antigravitySignedIn(command, { ...env, FAKE_STATUS: 'unsupported' }), null);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('native Windows PATH and npm shim discovery', { skip: process.platform !== 'win32' }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'agent 中文 '));
  try {
    const file = join(folder, 'sample.cmd');
    writeFileSync(file, '@echo off');
    assert.equal(await findProgram('sample', [], { environment: async () => ({ Path: folder }) }), file);
    writeFileSync(join(folder, 'sample.exe'), 'test');
    assert.equal(await findProgram('sample', [], { environment: async () => ({ Path: folder }) }), join(folder, 'sample.exe'));
    const env = await loginEnvironment('this-shell-does-not-exist')();
    assert.ok(env.USERPROFILE);
    assert.equal(env.ORZEN_TOKEN, undefined);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
