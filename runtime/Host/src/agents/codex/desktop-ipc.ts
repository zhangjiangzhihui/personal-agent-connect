import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { lstat } from 'node:fs/promises';
import { connect, type Socket } from 'node:net';

const MAX_FRAME = 32 * 1024 * 1024;
const REQUEST_TIMEOUT = 22_000;
const LOST = '与桌面 Codex 的连接已中断，请先刷新会话确认结果';
const UNCONFIRMED = '桌面 Codex 未确认操作，请先查看原会话再重试';
const UNAVAILABLE = '无法连接持有这条会话的桌面 Codex，请确认原会话仍然打开';

// Desktop's local client-coordination protocol. Remodex documents the same
// approach: https://github.com/Emanuele-web04/remodex#desktop-sync
export class DesktopIpc extends EventEmitter<{ state: []; disconnected: [] }> {
  #socket: Socket;
  #threadId: string;
  #clientId = 'initializing-client';
  #owner: string | null = null;
  #closed = new AbortController();
  #pending = new Map<string, (frame: Record<string, any>) => void>();
  #header = Buffer.alloc(4);
  #read = 0;
  #body: Buffer | null = null;
  #revision: number | undefined;
  #resnapshot: NodeJS.Timeout | undefined;
  state: Record<string, any> | null = null;

  private constructor(socket: Socket, threadId: string) {
    super();
    this.#socket = socket;
    this.#threadId = threadId;
    socket.on('data', chunk => this.#consume(chunk));
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      clearTimeout(this.#resnapshot);
      this.#closed.abort(new Error(LOST));
      this.emit('disconnected');
    });
  }

  static async open(path: string, threadId: string): Promise<DesktopIpc> {
    const info = await lstat(path).catch(() => null);
    if (!info?.isSocket() || info.uid !== process.getuid?.()) throw new Error(UNAVAILABLE);
    const ipc = new DesktopIpc(connect(path), threadId);
    try {
      const hello = await ipc.#request('initialize', 1, { clientType: 'personal-agent' }, 2_000);
      if (typeof hello.result?.clientId !== 'string' || !hello.result.clientId) throw new Error(UNAVAILABLE);
      ipc.#clientId = hello.result.clientId;
      const owner = await ipc.#request('thread-owner-discovery', 1, { hostId: 'local', conversationId: threadId });
      if (typeof owner.handledByClientId !== 'string' || !owner.handledByClientId || owner.result?.supportsUntrustedAppInput !== true) {
        throw new Error(UNAVAILABLE);
      }
      ipc.#owner = owner.handledByClientId;
      ipc.#follow(true);
      await ipc.waitForState(() => true, 4_000);
      return ipc;
    } catch (error) {
      ipc.close();
      throw error;
    }
  }

  async action(method: 'thread-follower-start-turn' | 'thread-follower-interrupt-turn', version: number, params: object): Promise<any> {
    const response = await this.#request(method, version, { ...params, conversationId: this.#threadId });
    if (response.handledByClientId !== this.#owner) throw new Error(UNCONFIRMED);
    return response.result;
  }

  async waitForState(predicate: (state: Record<string, any>) => boolean, timeout: number, signal?: AbortSignal): Promise<Record<string, any>> {
    const deadline = AbortSignal.any([this.#closed.signal, AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]);
    for (;;) {
      deadline.throwIfAborted();
      if (this.state && predicate(this.state)) return this.state;
      await once(this, 'state', { signal: deadline }).catch(() => {
        throw this.#closed.signal.reason ?? signal?.reason ?? new Error('等待桌面 Codex 会话状态超时');
      });
    }
  }

  close(): void {
    if (this.#socket.destroyed || this.#closed.signal.aborted) return;
    try { this.#follow(false); } catch { /* Closing still removes this follower. */ }
    this.#closed.abort(new Error(LOST));
    this.#socket.end();
    this.#socket.destroySoon();
  }

  #follow(following: boolean): void {
    if (!this.#owner) return;
    this.#write({ type: 'broadcast', method: 'thread-stream-following-changed', version: 1,
      sourceClientId: this.#clientId, targetClientIds: [this.#owner],
      params: { conversationId: this.#threadId, hostId: 'local', following } });
  }

  #write(frame: object): void {
    if (this.#socket.destroyed || this.#closed.signal.aborted) throw new Error(LOST);
    const content = Buffer.from(JSON.stringify(frame));
    if (content.length + this.#socket.writableLength > MAX_FRAME) throw new Error('桌面 Codex 消息过大');
    const header = Buffer.alloc(4);
    header.writeUInt32LE(content.length);
    this.#socket.write(Buffer.concat([header, content]));
  }

  #request(method: string, version: number, params: object, timeout = REQUEST_TIMEOUT): Promise<Record<string, any>> {
    return new Promise((resolve, reject) => {
      this.#closed.signal.throwIfAborted();
      const requestId = randomUUID();
      const finish = () => {
        clearTimeout(timer);
        this.#closed.signal.removeEventListener('abort', lost);
        this.#pending.delete(requestId);
      };
      const lost = () => { finish(); reject(new Error(LOST)); };
      const timer = setTimeout(() => { finish(); reject(new Error(method === 'initialize' ? UNAVAILABLE : UNCONFIRMED)); }, timeout);
      this.#closed.signal.addEventListener('abort', lost, { once: true });
      this.#pending.set(requestId, frame => {
        finish();
        if (frame.method === method && frame.resultType === 'success') resolve(frame);
        else if (frame.error === 'no-client-found') reject(new Error(UNAVAILABLE));
        else if (frame.error === 'request-version-mismatch' || frame.error === 'no-handler-for-request') reject(new Error('当前桌面 Codex 版本不支持接续这条会话'));
        else reject(new Error(UNCONFIRMED));
      });
      try {
        this.#write({ type: 'request', requestId, method, version, sourceClientId: this.#clientId,
          ...(this.#owner ? { targetClientId: this.#owner } : {}), params });
      } catch (error) { finish(); reject(error); }
    });
  }

  #consume(chunk: Buffer): void {
    let offset = 0;
    while (offset < chunk.length) {
      const target = this.#body ?? this.#header;
      const copied = chunk.copy(target, this.#read, offset, offset + target.length - this.#read);
      offset += copied;
      this.#read += copied;
      if (this.#read < target.length) return;
      this.#read = 0;
      if (!this.#body) {
        const length = target.readUInt32LE();
        if (!length || length > MAX_FRAME) { this.#socket.destroy(); return; }
        this.#body = Buffer.allocUnsafe(length);
        continue;
      }
      this.#body = null;
      try { this.#receive(JSON.parse(target.toString('utf8'))); }
      catch { this.#socket.destroy(); return; }
    }
  }

  #receive(frame: Record<string, any>): void {
    if (frame.type === 'response') this.#pending.get(frame.requestId)?.(frame);
    if (frame.type === 'client-discovery-request') {
      this.#write({ type: 'client-discovery-response', requestId: frame.requestId, response: { canHandle: false } });
    }
    if (frame.type !== 'broadcast' || frame.sourceClientId !== this.#owner || !this.#owner) return;
    const params = frame.params;
    if (frame.method === 'client-status-changed' && params?.status === 'disconnected') this.#socket.destroy();
    if (params?.conversationId !== this.#threadId || params.hostId !== 'local') return;
    if (frame.method === 'thread-stream-following-status-requested') this.#follow(true);
    if (frame.method !== 'thread-stream-state-changed' || ![11, 13].includes(frame.version)) return;
    const change = params.change;
    if (change?.type === 'snapshot' && change.conversationState?.id === this.#threadId) {
      clearTimeout(this.#resnapshot);
      this.#resnapshot = undefined;
      this.state = change.conversationState;
    } else if (change?.type === 'patches') {
      try {
        if (!this.state || (change.baseRevision !== undefined && change.baseRevision !== this.#revision)) throw new Error('Missing baseline');
        applyPatches(this.state, change.patches);
      } catch {
        this.state = null;
        if (!this.#resnapshot) {
          this.#follow(true);
          this.#resnapshot = setTimeout(() => this.#socket.destroy(), 4_000);
        }
        return;
      }
    } else return;
    this.#revision = change.revision;
    this.emit('state');
  }
}

function applyPatches(state: Record<string, any>, patches: any[]): void {
  if (!Array.isArray(patches) || patches.length > 4096) throw new Error('Invalid desktop patch');
  for (const { path, op, value } of patches) {
    if (!Array.isArray(path) || !path.length || path.length > 40 || path.some(key =>
      !['string', 'number'].includes(typeof key) || ['__proto__', 'constructor', 'prototype'].includes(String(key)))) throw new Error('Invalid desktop patch path');
    let parent: any = state;
    for (const key of path.slice(0, -1)) {
      if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent, key)) throw new Error('Missing patch path');
      parent = parent[key];
    }
    const key = path.at(-1);
    if (!parent || typeof parent !== 'object' || !['add', 'remove', 'replace'].includes(op)) throw new Error('Invalid desktop patch');
    if (Array.isArray(parent)) {
      if (!Number.isInteger(key) || key < 0 || key > parent.length || (op !== 'add' && key === parent.length)) throw new Error('Invalid desktop index');
      if (op === 'add') parent.splice(key, 0, value);
      else if (op === 'remove') parent.splice(key, 1);
      else parent[key] = value;
    } else if (op === 'remove') delete parent[key];
    else parent[key] = value;
  }
}
