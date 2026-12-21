import { homedir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import type { AgentInventory, NativeConfig, NativeServer } from '../../contracts/agents.ts';
import { filled, ownFields, sharedSkillFolder } from '../native-config.ts';
import type { CodexAppServer } from './client.ts';

/// The timeout is not among them: a server copied from an agent with no such setting keeps the one it has.
const COMMON = ['command', 'args', 'env', 'cwd', 'url', 'http_headers'];

/// Only display fields cross the Host connection. Configuration may include commands and secrets.
export async function codexInventory(server: CodexAppServer, cwd: string): Promise<AgentInventory> {
  const [skills, plugins, config, status] = await Promise.allSettled([
    server.request('skills/list', { cwds: [cwd] }),
    server.request('plugin/installed', { cwds: [cwd] }),
    server.request('config/read', { cwd, includeLayers: false }),
    mcpStatus(server)
  ]);
  if ([skills, plugins, config, status].every(result => result.status === 'rejected')) {
    throw new Error('无法读取 Codex 配置');
  }
  const entries: Record<string, Record<string, unknown>> = config.status === 'fulfilled' ? config.value.config?.mcp_servers ?? {} : {};
  const byName = status.status === 'fulfilled' ? status.value : new Map<string, NonNullable<AgentInventory['mcp']>[number]>();
  for (const [name, entry] of Object.entries(entries)) {
    if (!entry || typeof entry !== 'object') continue;
    const live = byName.get(name);
    byName.set(name, {
      name, enabled: entry.enabled !== false,
      transport: typeof entry.command === 'string' ? 'stdio' : typeof entry.url === 'string' ? 'HTTP' : undefined,
      auth: live?.auth, tools: live?.tools ?? []
    });
  }
  type Plugin = NonNullable<AgentInventory['plugins']>[number];
  const installed = new Map<string, Plugin>();
  if (plugins.status === 'fulfilled') {
    for (const market of plugins.value.marketplaces ?? []) {
      for (const plugin of market.plugins ?? []) {
        if (!plugin.installed || typeof plugin.id !== 'string') continue;
        installed.set(plugin.id, { id: plugin.id, name: String(plugin.interface?.displayName ?? plugin.name ?? plugin.id), enabled: plugin.enabled === true });
      }
    }
  }
  return {
    skills: skills.status === 'fulfilled' ? (skills.value.data?.[0]?.skills ?? []).map((skill: Record<string, any>) => ({
      name: String(skill.name), description: String(skill.interface?.shortDescription ?? skill.description ?? '').slice(0, 500), enabled: skill.enabled !== false
    })).slice(0, 500) : null,
    plugins: plugins.status === 'fulfilled' ? [...installed.values()].slice(0, 500) : null,
    mcp: config.status === 'fulfilled' || status.status === 'fulfilled' ? [...byName.values()].slice(0, 500) : null
  };
}

async function mcpStatus(server: CodexAppServer) {
  const rows = new Map<string, NonNullable<AgentInventory['mcp']>[number]>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await server.request('mcpServerStatus/list', { limit: 100, detail: 'toolsAndAuthOnly', cursor });
    for (const row of page.data ?? []) {
      if (typeof row.name !== 'string') continue;
      rows.set(row.name, { name: row.name, auth: row.authStatus, tools: Object.keys(row.tools ?? {}).slice(0, 50) });
    }
    cursor = typeof page.nextCursor === 'string' ? page.nextCursor : undefined;
    if (cursor && seen.has(cursor)) break;
    if (cursor) seen.add(cursor);
  } while (cursor && seen.size < 5);
  return rows;
}

/// Codex's `config.toml` through its App Server, which writes one key and leaves the file's comments
/// and order alone, and its skill folders.
export function codexNativeConfig(server: () => Promise<CodexAppServer>, environment: () => Promise<NodeJS.ProcessEnv>): NativeConfig {
  const home = async () => (await environment()).CODEX_HOME || join(homedir(), '.codex');
  /// Only the user's own file: a project's or the system's are not for here.
  const entries = async (): Promise<Record<string, Record<string, any>>> => {
    const { layers } = await (await server()).request('config/read', { includeLayers: true });
    const layer = (layers as { name: { type: string; profile?: string | null }; config: Record<string, any> }[]).find(entry => entry.name.type === 'user' && !entry.name.profile);
    return layer?.config?.mcp_servers ?? {};
  };
  const write = async (name: string, value: unknown) => {
    await (await server()).request('config/value/write', { keyPath: `mcp_servers.${name}`, value, mergeStrategy: 'replace' });
  };
  return {
    servers: async () => Object.fromEntries(Object.entries(await entries()).map(([name, entry]) => [name, fromEntry(entry)])),
    setServer: async (name, value) => {
      if (value.sse) throw new Error('Codex 不支持 SSE 方式的 MCP');
      await write(name, { ...ownFields((await entries())[name], COMMON), ...toEntry(value) });
    },
    removeServer: async name => write(name, null),
    skillFolders: async () => ({ own: join(await home(), 'skills'), shared: sharedSkillFolder(await environment()) }),
    pluginSkills: async () => {
      const plugins = `${join(await home(), 'plugins')}${sep}`;
      const response = await (await server()).request('skills/list', { cwds: [homedir()], forceReload: true });
      return ((response.data?.[0]?.skills ?? []) as { path: string }[]).filter(skill => skill.path.startsWith(plugins)).map(skill => ({
        folder: dirname(skill.path),
        // plugins/cache/<marketplace>/<plugin>/…
        plugin: skill.path.slice(plugins.length).split(sep)[2] ?? basename(dirname(skill.path))
      }));
    }
  };
}

function fromEntry(entry: Record<string, any>): NativeServer {
  return {
    command: entry.command, args: entry.args, env: entry.env, cwd: entry.cwd, url: entry.url, headers: entry.http_headers,
    toolTimeoutSeconds: entry.tool_timeout_sec, disabled: entry.enabled === false
  };
}

function toEntry(server: NativeServer): Record<string, unknown> {
  return filled({
    command: server.command, args: server.args, env: server.env, cwd: server.cwd, url: server.url, http_headers: server.headers, tool_timeout_sec: server.toolTimeoutSeconds
  });
}
