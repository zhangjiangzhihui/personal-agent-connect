import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/// A Host operator can set a proxy for Codex without rerouting other agents or the tunnel.
export async function codexEnvironment(dataDirectory: string, login: () => Promise<NodeJS.ProcessEnv>): Promise<() => Promise<NodeJS.ProcessEnv>> {
  let value: string;
  try { value = (await readFile(join(dataDirectory, 'codex-proxy'), 'utf8')).trim(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return login;
    throw error;
  }
  const proxy = new URL(value);
  if (!['http:', 'https:'].includes(proxy.protocol) || !proxy.hostname || proxy.pathname !== '/' || proxy.search || proxy.hash) {
    throw new Error('codex-proxy must contain a single HTTP or HTTPS proxy URL.');
  }
  return async () => {
    const env = await login();
    const noProxy = [env.no_proxy, env.NO_PROXY, 'localhost', '127.0.0.1', '::1'].filter(Boolean).join(',');
    return { ...env, HTTP_PROXY: value, HTTPS_PROXY: value, http_proxy: value, https_proxy: value, NO_PROXY: noProxy, no_proxy: noProxy };
  };
}
