import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

export function defaultState(platform = process.platform, env = process.env) {
    return platform === 'win32'
        ? join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'personal-agent-connect')
        : join(homedir(), '.local/share/personal-agent-connect');
}

export function controlEndpoint(state, platform = process.platform) {
    const id = createHash('sha256').update(state.toLowerCase()).digest('hex').slice(0, 40);
    if (platform === 'win32') return '\\\\.\\pipe\\personal-agent-' + id;
    return platform === 'darwin' ? './control.sock' : '\0personal-agent-' + createHash('sha256').update(state).digest('hex').slice(0, 40);
}

/// On Windows mode bits do not protect keys. Apply an explicit current-user/System DACL.
/// Paths travel through the environment, never interpolated into a PowerShell command.
export function secureWindowsPath(path, directory = false) {
    const script = `
$ErrorActionPreference = 'Stop'
$env:PSModulePath = "$PSHOME\\Modules"
$path = $env:PERSONAL_AGENT_ACL_PATH
$item = Get-Item -LiteralPath $path -Force
if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'State paths must not be links' }
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$acl = Get-Acl -LiteralPath $path
$acl.SetAccessRuleProtection($true, $false)
foreach ($existing in @($acl.Access)) { $acl.RemoveAccessRuleSpecific($existing) }
foreach ($who in @($sid, $system)) {
  $rule = [Security.AccessControl.FileSystemAccessRule]::new($who, 'FullControl', '${directory ? 'ContainerInherit, ObjectInherit' : 'None'}', 'None', 'Allow')
  $acl.AddAccessRule($rule)
}

Set-Acl -LiteralPath $path -AclObject $acl
`;
    const program = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const result = spawnSync(program, ['-NoProfile', '-NonInteractive', '-Command', script], {
        env: { ...process.env, PERSONAL_AGENT_ACL_PATH: path }, encoding: 'utf8', windowsHide: true, timeout: 20_000
    });
    if (result.error || result.status !== 0) {
        const detail = (result.error?.message || result.stderr || `exit ${result.status}`).replaceAll(path, '<state>').trim().slice(-1500);
        throw new Error('无法保护连接目录的 Windows 权限：' + detail);
    }
}

export function stopChild(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform !== 'win32') { child.kill(); return; }
    if (!child.pid) return;
    spawnSync(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 10_000 });
}
