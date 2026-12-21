import { readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

interface CodexAccount { id: string; name: string; home: string }

/// Each entry is an additional Codex driver, with a different login and native thread store.
/// No file means the default `codex` driver remains the only one.
export async function additionalCodexAccounts(dataDirectory: string, environment: () => Promise<NodeJS.ProcessEnv>, reservedIDs: string[]): Promise<CodexAccount[]> {
  let text: string;
  try { text = await readFile(join(dataDirectory, 'codex-accounts.json'), 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error('codex-accounts.json must contain an array.');
  const ids = new Set(reservedIDs);
  const defaultHome = resolve((await environment()).CODEX_HOME || join(homedir(), '.codex'));
  const homes = new Set([await realpath(defaultHome).catch(error => {
    if (error.code === 'ENOENT') return defaultHome;
    throw error;
  })]);
  const accounts: CodexAccount[] = [];
  for (const entry of parsed) {
    const { id, name, home } = (entry ?? {}) as Partial<CodexAccount>;
    if (typeof id !== 'string' || !/^codex-[a-z0-9][a-z0-9-]{0,47}$/.test(id) || ids.has(id)) {
      throw new Error('Each additional Codex account requires a unique codex-* ID.');
    }
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || typeof home !== 'string' || !isAbsolute(home)) {
      throw new Error('Each additional Codex account requires a display name and an absolute CODEX_HOME path.');
    }
    const normalized = await realpath(home);
    if (homes.has(normalized)) throw new Error('Each Codex account requires a different CODEX_HOME.');
    ids.add(id);
    homes.add(normalized);
    accounts.push({ id, name: name.trim(), home: normalized });
  }
  return accounts;
}
