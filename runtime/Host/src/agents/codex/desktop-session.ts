import type { AgentEvent, AgentSession, AgentSettings, AgentTurnInput } from '../../contracts/agents.ts';
import { errorText } from '../../contracts/errors.ts';
import { parseCommand } from '../commands.ts';
import { fileNote, isImage } from '../attachments.ts';
import { DesktopIpc } from './desktop-ipc.ts';
import { DESKTOP_TERMINAL, desktopTurns } from './desktop-state.ts';
import { itemEvent, turnEnded } from './mapping.ts';

const WAIT = 10 * 60_000;
const DESKTOP_STATUS = 'codex-desktop';
const UNCONFIRMED = '桌面 Codex 未确认这一轮，请先查看原会话再重试';

type Run = {
  controller: AbortController;
  ipc: DesktopIpc | null;
  turnId: string | null;
  phase: 'waiting' | 'starting' | 'running';
  items: Map<string, string>;
  stopRequested: boolean;
};

/** The Desktop remains the native writer. Host mirrors only the turn it submitted. */
export class CodexDesktopSession implements AgentSession {
  readonly nativeId: string;
  readonly canSteer = false;
  #path: string;
  #cwd: string;
  #emit: (event: AgentEvent) => void;
  #run: Run | null = null;
  #closed = false;
  #lastStatus: string | null = null;

  constructor(threadId: string, path: string, cwd: string, emit: (event: AgentEvent) => void) {
    this.nativeId = threadId;
    this.#path = path;
    this.#cwd = cwd;
    this.#emit = emit;
  }

  async send(input: AgentTurnInput): Promise<void> {
    if (this.#closed || this.#run) throw new Error('桌面 Codex 正在处理这条会话');
    const command = parseCommand(input.text);
    if (command?.name === 'compact' || command?.name === 'review') throw new Error('请在桌面 Codex 中执行此命令');
    // The desktop already owns the thread. Its visible user message must not
    // include Host extension context, such as handoff history and working-tree notices.
    const files = input.attachments.filter(attachment => !isImage(attachment)).map(fileNote);
    const text = [...files, input.text.trim()].filter(Boolean).join('\n\n');
    const parts = [
      ...(text ? [{ type: 'text', text, text_elements: [] }] : []),
      ...input.attachments.filter(isImage).map(attachment => ({ type: 'localImage', path: attachment.path }))
    ];
    if (!parts.length) throw new Error('请输入消息或添加附件');
    const run: Run = { controller: new AbortController(), ipc: null, turnId: null, phase: 'waiting', items: new Map(), stopRequested: false };
    this.#run = run;
    try {
      run.ipc = await DesktopIpc.open(this.#path, this.nativeId);
      if (run.controller.signal.aborted) { run.ipc.close(); return; }
      const ready = (state: Record<string, any>) => {
        if (state.cwd !== this.#cwd) throw new Error('桌面 Codex 会话的工作目录已变化，请在电脑上确认');
        return desktopTurns(state).every(turn => DESKTOP_TERMINAL.has(turn.status));
      };
      if (ready(run.ipc.state!)) {
        await this.#start(run, parts, input.messageId);
      } else {
        this.#status('桌面 Codex 正在处理上一轮，结束后会发送这条消息');
        void run.ipc.waitForState(ready, WAIT, run.controller.signal)
          .then(() => this.#start(run, parts, input.messageId))
          .catch(error => this.#fail(run, error));
      }
    } catch (error) {
      if (this.#run !== run) return;
      this.#dispose(run);
      throw error;
    }
  }

  async #start(run: Run, parts: Record<string, unknown>[], messageId: string): Promise<void> {
    if (this.#run !== run || !run.ipc) return;
    run.phase = 'starting';
    this.#status('正在桌面 Codex 中继续这条会话');
    const result = await run.ipc.action('thread-follower-start-turn', 2, {
      turnStart: {
        request: { threadId: this.nativeId, input: parts, clientUserMessageId: messageId },
        context: { inheritThreadSettings: true }
      }
    });
    if (this.#run !== run) return;
    const id = result?.result?.turn?.id;
    if (typeof id !== 'string' || !id) throw new Error(UNCONFIRMED);
    run.turnId = id;
    run.phase = 'running';
    run.ipc.on('state', () => {
      try { this.#project(run); }
      catch (error) { this.#fail(run, error); }
    });
    run.ipc.once('disconnected', () => this.#fail(run, new Error(UNCONFIRMED)));
    this.#project(run);
    if (this.#run === run && run.stopRequested) await this.#stopDesktopTurn(run).catch(() => undefined);
  }

  #project(run: Run): void {
    const state = run.ipc?.state;
    if (!state || this.#run !== run) return;
    const turn = desktopTurns(state).find(entry => entry.id === run.turnId);
    if (!turn) return;
    const done = DESKTOP_TERMINAL.has(turn.status);
    const complete = new Set(Array.isArray(turn.completedItemIds) ? turn.completedItemIds : []);
    for (const item of Array.isArray(turn.items) ? turn.items : []) {
      const phase = done || complete.has(item?.id) || typeof item?.completedAtMs === 'number' ? 'completed' : 'started';
      const event = itemEvent(this.nativeId, item, phase);
      if (!event) continue;
      const content = JSON.stringify(event);
      if (run.items.get(event.nativeId) === content) continue;
      run.items.set(event.nativeId, content);
      this.#emit(event);
    }
    if (!done) {
      this.#status(state.requests?.some((request: any) => request?.completed !== true)
        ? '桌面 Codex 正在等待确认，请在电脑上处理' : '正在桌面 Codex 中继续这条会话');
      return;
    }
    this.#dispose(run);
    const event = turnEnded(turn, null, null);
    // The desktop owns the original thread. Its failures must never trigger a Host rebuild.
    if (event.type === 'turnEnded' && event.failure?.class === 'session') event.failure.class = 'provider';
    this.#emit(event);
  }

  #status(text: string | null): void {
    if (text === this.#lastStatus) return;
    this.#lastStatus = text;
    this.#emit({ type: 'info', status: { key: DESKTOP_STATUS, text } });
  }

  #dispose(run: Run): void {
    if (this.#run !== run) return;
    this.#run = null;
    run.controller.abort();
    run.ipc?.close();
    this.#status(null);
  }

  #fail(run: Run, error: unknown): void {
    if (this.#run !== run) return;
    this.#dispose(run);
    this.#emit({ type: 'turnEnded', status: 'failed', failure: { class: 'transport', message: errorText(error) },
      usage: null, durationMs: null, nativeTurnId: run.turnId });
  }

  async interrupt(): Promise<void> {
    const run = this.#run;
    if (!run) return;
    if (run.phase === 'waiting') {
      this.#dispose(run);
      this.#emit({ type: 'turnEnded', status: 'interrupted', failure: null, usage: null, durationMs: null });
    } else {
      run.stopRequested = true;
      if (run.turnId) await this.#stopDesktopTurn(run);
    }
  }

  async #stopDesktopTurn(run: Run): Promise<void> {
    await run.ipc?.action('thread-follower-interrupt-turn', 4, { expectedTurnId: run.turnId, mode: 'user-stop' });
  }

  async steer(): Promise<void> { throw new Error('请将消息排到桌面 Codex 当前回复之后'); }

  async update(settings: AgentSettings): Promise<'applied' | 'restart'> {
    return settings.permissionMode === undefined ? 'applied' : 'restart';
  }

  async close(): Promise<void> {
    this.#closed = true;
    if (this.#run) this.#dispose(this.#run);
  }
}
