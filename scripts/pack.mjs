import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const source = fileURLToPath(new URL('..', import.meta.url));
const parent = resolve(source, '../..');
const monorepo = resolve(source) === join(parent, 'PersonalAgent', 'Connector');
const root = monorepo ? parent : source;
const runtimeSource = monorepo ? root : join(source, 'runtime');
const output = resolve(process.argv[2] || join(root, 'outputs'));
await mkdir(output, { recursive: true });
const temporary = await mkdtemp(join(output, '.connector-pack-'));
try {
    const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
    const stage = join(temporary, 'package');
    await mkdir(stage);
    for (const entry of [...manifest.files, 'package.json', 'README.md', 'LICENSE']) {
        if (entry === 'runtime') continue;
        if (entry === 'npm-shrinkwrap.json') {
            await cp(join(source, 'package-lock.json'), join(stage, entry));
            continue;
        }
        const from = join(source, entry);
        if (!existsSync(from)) throw new Error(`缺少发布文件：${entry}，请先构建 Windows 隧道。`);
        await cp(from, join(stage, entry), { recursive: true });
    }
    const host = join(stage, 'runtime', 'Host');
    await mkdir(host, { recursive: true });
    for (const entry of ['src', 'package.json']) {
        await cp(join(runtimeSource, 'Host', entry), join(host, entry), { recursive: true });
    }
    const hostLock = ['package-lock.json', 'npm-shrinkwrap.json'].map(file => join(runtimeSource, 'Host', file)).find(existsSync);
    if (!hostLock) throw new Error('Host dependency lockfile is missing');
    await cp(hostLock, join(host, 'npm-shrinkwrap.json'));
    await cp(monorepo ? join(root, 'LICENSE') : join(runtimeSource, 'Host', 'LICENSE'), join(host, 'LICENSE'));
    await mkdir(join(stage, 'runtime', 'Config'));
    await cp(join(runtimeSource, 'Config', 'identity.xcconfig'), join(stage, 'runtime', 'Config', 'identity.xcconfig'));
    const npm = [process.env.npm_execpath && join(dirname(process.env.npm_execpath), 'npm-cli.js'),
        join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')].find(path => path && existsSync(path));
    const run = npm ? [process.execPath, [npm, 'pack', '--json', '--pack-destination', output]]
        : ['npm', ['pack', '--json', '--pack-destination', output]];
    const packed = spawnSync(run[0], run[1], { cwd: stage, encoding: 'utf8', windowsHide: true });
    if (packed.error || packed.status !== 0) throw new Error(packed.error?.message || packed.stderr);
    const result = JSON.parse(packed.stdout)[0];
    const paths = new Set(result.files.map(file => file.path));
    for (const file of ['cli.mjs', 'connect.mjs', 'platform.mjs', 'prepare-windows.mjs', 'windows-assets.json', 'npm-shrinkwrap.json',
        'runtime/Host/npm-shrinkwrap.json',
        'runtime/Host/src/main.ts', 'runtime/Host/src/contracts/native-command.ts', 'runtime/Config/identity.xcconfig',
        'tunnel/orzen-tunnel-windows-x64.exe']) {
        if (!paths.has(file)) throw new Error(`发布包缺少 ${file}`);
    }
    if ([...paths].some(path => /(?:^|\/)(?:host\.sqlite(?:-.*)?|invite\.png|owner\.pem|host\.key|control\.key)$/.test(path))) {
        throw new Error('发布包包含运行数据，拒绝交付');
    }
    console.log(join(output, result.filename));
    console.log(`${result.entryCount} files; ${(result.size / 1024 / 1024).toFixed(1)} MiB`);
} finally { await rm(temporary, { recursive: true, force: true }); }
