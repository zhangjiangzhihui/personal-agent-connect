import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFile, type ChildProcess } from 'node:child_process';

/// npm's Windows wrappers are command scripts, not executables. Run their JavaScript
/// entry with Node directly, without putting prompts or arguments through cmd.exe.
export function nativeCommand(command: string, args: string[], platform = process.platform): { command: string; args: string[] } {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(command)) return { command, args };
  const wrapper = readFileSync(command, 'utf8');
  const entries = [...wrapper.matchAll(/"%dp0%[\\/]([^"\r\n]+\.(?:[cm]?js))"/gi)];
  for (const entry of entries) {
    const script = resolve(dirname(command), entry[1]!.replaceAll('\\', '/'));
    if (existsSync(script)) return { command: process.execPath, args: [script, ...args] };
  }
  throw new Error(`无法直接启动 ${command}，请配置原生 .exe 或标准 npm CLI 入口`);
}

export function stopNativeProcess(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform !== 'win32') { child.kill(signal); return; }
  if (!child.pid) return;
  const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  execFile(taskkill, ['/PID', String(child.pid), '/T', ...(signal === 'SIGKILL' ? ['/F'] : [])],
    { windowsHide: true, timeout: 10_000 }, () => undefined);
}
