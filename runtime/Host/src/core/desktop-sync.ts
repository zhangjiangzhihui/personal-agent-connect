import type { AgentDriver } from '../contracts/agents.ts';
import type { DesktopObservation, DesktopTurn } from '../contracts/desktop.ts';
import type { Log } from '../contracts/extensions.ts';
import type { Store } from '../store/store.ts';
import { reconcileDesktopTurns } from './transitions/desktop.ts';

const RETRY_MS = 8_000;
const UPDATE_MS = 150;
const WAIT_FOR_HOST_MS = 750;

interface Watch {
  conversationId: string;
  nativeId: string;
  connections: Set<string>;
  link: DesktopObservation | null;
  reconnect?: NodeJS.Timeout;
  update?: NodeJS.Timeout;
  opening: boolean;
  reading: boolean;
  backlog: DesktopTurn[];
}

/** Follows an imported Desktop thread while at least one client watches its Host conversation. */
export class DesktopSync {
  #watches = new Map<string, Watch>();
  #store: Store;
  #driver: AgentDriver;
  #observe: (nativeId: string) => Promise<DesktopObservation>;
  #log: Log;

  constructor(store: Store, driver: AgentDriver, observe: (nativeId: string) => Promise<DesktopObservation>, log: Log) {
    this.#store = store;
    this.#driver = driver;
    this.#observe = observe;
    this.#log = log;
  }

  watch(connection: string, conversationId: string): void {
    const conversation = this.#store.conversation(conversationId);
    const imported = conversation?.imported;
    if (!conversation || !imported || conversation.deletedAt || imported.agent !== this.#driver.id || conversation.agent !== imported.agent) return;
    if (this.#store.latestThread(conversationId, imported.agent)?.nativeId !== imported.nativeId) return;
    let watch = this.#watches.get(conversationId);
    if (!watch) {
      watch = { conversationId, nativeId: imported.nativeId, connections: new Set(), link: null, opening: false, reading: false, backlog: [] };
      this.#watches.set(conversationId, watch);
    }
    watch.connections.add(connection);
    void this.#connect(watch);
    void this.#read(watch);
  }

  unwatch(connection: string, conversationId: string): void {
    const watch = this.#watches.get(conversationId);
    if (watch?.connections.delete(connection) && !watch.connections.size) this.#release(watch);
  }

  disconnect(connection: string): void {
    for (const id of this.#watches.keys()) this.unwatch(connection, id);
  }

  close(): void {
    for (const watch of this.#watches.values()) this.#release(watch);
  }

  async #connect(watch: Watch): Promise<void> {
    if (watch.opening || watch.link || !watch.connections.size) return;
    clearTimeout(watch.reconnect);
    watch.opening = true;
    try {
      const link = await this.#observe(watch.nativeId);
      if (!watch.connections.size) { link.close(); return; }
      watch.link = link;
      link.onChange(() => this.#schedule(watch));
      link.onClose(() => {
        watch.link = null;
        this.#retry(watch);
      });
      this.#schedule(watch);
    } catch {
      this.#retry(watch);
    } finally {
      watch.opening = false;
    }
  }

  #retry(watch: Watch): void {
    if (!watch.connections.size) return;
    clearTimeout(watch.reconnect);
    watch.reconnect = setTimeout(() => {
      void this.#read(watch);
      void this.#connect(watch);
    }, RETRY_MS).unref();
  }

  async #read(watch: Watch): Promise<void> {
    if (watch.reading || !watch.connections.size || !this.#driver.readSession) return;
    watch.reading = true;
    try {
      const history = await this.#driver.readSession(watch.nativeId);
      if (!watch.connections.size || history.nativeId !== watch.nativeId) return;
      watch.backlog = history.turns.flatMap(turn => {
        // A separate app-server can see a live Desktop turn as interrupted while its rollout is still open.
        if (!turn.nativeTurnId || (turn.status === 'interrupted' && !turn.completedAt)) return [];
        return [{ ...turn, nativeTurnId: turn.nativeTurnId }];
      });
      this.#schedule(watch);
    } catch {
      this.#log('desktop.sync.history_unavailable', { conversationId: watch.conversationId });
    } finally {
      watch.reading = false;
    }
  }

  #schedule(watch: Watch, delay = UPDATE_MS): void {
    if (watch.update || !watch.connections.size) return;
    watch.update = setTimeout(() => {
      watch.update = undefined;
      try { this.#project(watch); }
      catch { this.#log('desktop.sync.projection_failed', { conversationId: watch.conversationId }); }
    }, delay).unref();
  }

  #project(watch: Watch): void {
    const conversation = this.#store.conversation(watch.conversationId);
    const thread = this.#store.latestThread(watch.conversationId, this.#driver.id);
    if (!conversation || conversation.deletedAt || conversation.agent !== this.#driver.id || thread?.nativeId !== watch.nativeId) {
      this.#release(watch);
      return;
    }
    // Host-owned turns already stream via the runner and claim their native ID when they settle.
    const local = this.#store.runningTurn(conversation.id);
    const turns = new Map(local ? [] : watch.backlog.map(turn => [turn.nativeTurnId, turn]));
    for (const turn of watch.link?.turns() ?? []) {
      if (local && (!turn.clientMessageId || turn.clientMessageId === local.userItemId || turn.nativeTurnId === local.nativeTurnId)) continue;
      turns.set(turn.nativeTurnId, turn);
    }
    const completed = new Set(this.#store.threadTurns(thread.id).map(turn => turn.nativeTurnId));
    const missing = [...turns.values()].filter(turn => !completed.has(turn.nativeTurnId)
      && (!turn.startedAt || turn.startedAt >= (conversation.imported?.at ?? conversation.createdAt)));
    if (missing.length) this.#store.write(tx => reconcileDesktopTurns(tx, conversation, thread, missing));
    if (local) this.#schedule(watch, WAIT_FOR_HOST_MS);
    else watch.backlog = [];
  }

  #release(watch: Watch): void {
    this.#watches.delete(watch.conversationId);
    watch.connections.clear();
    clearTimeout(watch.reconnect);
    clearTimeout(watch.update);
    watch.link?.close();
  }
}

