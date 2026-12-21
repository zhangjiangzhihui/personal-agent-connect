import { existsSync, createReadStream, createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { cp, mkdir, mkdtemp, rename, rm, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { secureWindowsPath, defaultState } from './platform.mjs';

export function npmEntry(env = process.env) {
    const candidates = [env.npm_execpath && join(dirname(env.npm_execpath), 'npm-cli.js'),
        join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')];
    const found = candidates.find(path => path && existsSync(path));
    if (!found) throw new Error('找不到 npm，请使用带 npm 的 Node.js 22.18+，或从 npm/npx 启动连接器。');
    return found;
}

export async function prepareWindows(env) {
    const packageRoot = fileURLToPath(new URL('.', import.meta.url));
    const { version } = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
    const [major, minor] = process.versions.node.split('.').map(Number);
    if (major < 22 || major === 22 && minor < 18) throw new Error('需要 Node.js 22.18 或更新版本。');
    if (process.arch !== 'x64') throw new Error('此包目前提供 Windows x64；ARM64 请使用 x64 Node.js，或等待原生 ARM64 发布。');
    const state = env.PERSONAL_AGENT_CONNECT_HOME || defaultState();
    await mkdir(state, { recursive: true });
    secureWindowsPath(state, true);
    const runtimes = join(state, 'runtimes');
    await mkdir(runtimes, { recursive: true });
    const target = join(runtimes, version);
    if (!existsSync(join(target, 'ready'))) {
        const source = join(packageRoot, 'runtime');
        const tunnel = join(packageRoot, 'tunnel', 'orzen-tunnel-windows-x64.exe');
        if (!existsSync(join(source, 'Host', 'src', 'main.ts'))) {
            throw new Error('此包缺少 Windows Host 源码，请使用完整 GitHub 发布版。');
        }
        const scratch = await mkdtemp(join(runtimes, '.prepare-'));
        try {
            console.error('首次运行：正在准备 Windows 连接服务和依赖，请稍候…');
            await cp(source, scratch, { recursive: true,
                filter: path => !relative(source, path).split(/[\\/]/).includes('node_modules') });
            const asset = JSON.parse(await readFile(join(packageRoot, 'windows-assets.json'), 'utf8'));
            if (!/^[a-f0-9]{64}$/.test(asset.sha256) || asset.name !== 'orzen-tunnel-windows-x64.exe') throw new Error('Windows 资源清单无效。');
            const destination = join(scratch, 'orzen-tunnel.exe');
            if (existsSync(tunnel)) await cp(tunnel, destination);
            else {
                console.error('正在下载已校验的 Windows 隧道程序…');
                const url = `https://github.com/zhangjiangzhihui/personal-agent-connect/releases/download/v${version}/${asset.name}`;
                const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
                if (!response.ok || !response.body) throw new Error(`Windows 隧道下载失败 (${response.status})，请检查 GitHub 连通性后重试。`);
                await pipeline(response.body, async function* (chunks) {
                    let total = 0;
                    for await (const chunk of chunks) {
                        total += chunk.length;
                        if (total > 64 * 1024 * 1024) throw new Error('Windows 隧道下载大小异常。');
                        yield chunk;
                    }
                }, createWriteStream(destination, { flags: 'wx', mode: 0o700 }));
            }
            const hash = createHash('sha256');
            for await (const chunk of createReadStream(destination)) hash.update(chunk);
            if (hash.digest('hex') !== asset.sha256) throw new Error('Windows 隧道校验失败，未启动任何程序。请重新下载官方发布包。');
            // Keep the worker outside npx's cache, which npm is free to remove later.
            const worker = join(scratch, 'connector');
            await mkdir(worker);
            for (const name of ['cli.mjs', 'connect.mjs', 'platform.mjs', 'prepare-windows.mjs',
                'hermes-recipient.mjs', 'invitation.mjs', 'server-placement.mjs', 'package.json', 'windows-assets.json', 'LICENSE']) {
                await cp(join(packageRoot, name), join(worker, name));
            }
            const lock = ['npm-shrinkwrap.json', 'package-lock.json'].find(name => existsSync(join(packageRoot, name)));
            if (!lock) throw new Error('连接器依赖锁文件缺失。');
            await cp(join(packageRoot, lock), join(worker, lock));
            const install = async cwd => {
                const child = spawn(process.execPath, [npmEntry(env), 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
                    { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
                child.stdout.pipe(process.stderr); child.stderr.pipe(process.stderr);
                await new Promise((resolve, reject) => {
                    child.once('error', reject);
                    child.once('exit', code => code === 0 ? resolve() : reject(new Error('依赖准备失败，请检查网络后重试。')));
                });
            };
            await install(join(scratch, 'Host'));
            await install(join(scratch, 'connector'));
            await writeFile(join(scratch, 'ready'), version);
            try { await rename(scratch, target); }
            catch (error) { if (!existsSync(join(target, 'ready'))) throw error; }
        } finally { await rm(scratch, { recursive: true, force: true }); }
    }
    env.PERSONAL_AGENT_CONNECT_HOME = state;
    env.PERSONAL_AGENT_RUNTIME = target;
    return join(target, 'connector', 'connect.mjs');
}
