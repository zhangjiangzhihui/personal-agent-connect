import { itemEvent } from './mapping.ts';
import type { HistoryTurn } from '../../contracts/agents.ts';
import type { DesktopObservation, DesktopTurn } from '../../contracts/desktop.ts';
import { DesktopIpc } from './desktop-ipc.ts';

type Turn = Record<string, any> & { id: string };
export const DESKTOP_TERMINAL = new Set(['completed', 'failed', 'interrupted']);

export function desktopTurns(state: Record<string, any>): Turn[] {
  const history = state.turnHistory?.kind === 'canonical' ? state.turnHistory.history : null;
  const entities = history?.entitiesByKey;
  const ordered = Array.isArray(history?.islands)
    ? history.islands.flatMap((island: Record<string, any>) => Array.isArray(island.entries) ? island.entries.map((entry: any) => typeof entry === 'string' ? entry : entry?.value ?? entry?.key) : [])
    : [];
  const turns = entities ? [...new Set([...ordered, ...Object.keys(entities)])].map(key => entities[key]).filter(Boolean) : state.turns;
  if (!Array.isArray(turns)) throw new Error('当前桌面 Codex 版本的会话状态无法读取');
  return turns.map(turn => {
    const id = turn?.turnId ?? turn?.id;
    if (typeof id !== 'string' || typeof turn.status !== 'string') throw new Error('无法识别桌面 Codex 的运行轮次');
    return { ...turn, id };
  });
}

export async function observeDesktop(path: string, threadId: string): Promise<DesktopObservation> {
  const ipc = await DesktopIpc.open(path, threadId);
  return {
    turns: () => ipc.state ? desktopHistory(threadId, ipc.state) : [],
    onChange: listener => { ipc.on('state', listener); },
    onClose: listener => { ipc.once('disconnected', listener); },
    close: () => ipc.close()
  };
}

const time = (value: unknown): string | null => typeof value === 'number' && value > 0 && value <= 8.64e15 ? new Date(value).toISOString() : null;

function desktopHistory(threadId: string, state: Record<string, any>): DesktopTurn[] {
  return desktopTurns(state).flatMap(turn => {
    const status = DESKTOP_TERMINAL.has(turn.status) ? turn.status as HistoryTurn['status'] : 'running';
    const items: Record<string, any>[] = Array.isArray(turn.items) ? turn.items : [];
    const prompt = items.find(item => item?.type === 'userMessage');
    const parts = prompt?.content ?? turn.params?.input;
    const text = Array.isArray(parts) ? parts.flatMap(part => part?.type === 'text' && typeof part.text === 'string' ? [part.text] : []).join('\n\n') : '';
    const startedAt = time(turn.turnStartedAtMs ?? prompt?.startedAtMs);
    const complete = new Set(Array.isArray(turn.completedItemIds) ? turn.completedItemIds : []);
    const client = turn.params?.clientUserMessageId ?? prompt?.clientId;
    if (!prompt && !text && status === 'running') return [];
    return [{
      nativeTurnId: turn.id, status, startedAt,
      completedAt: startedAt && typeof turn.durationMs === 'number' ? time(Date.parse(startedAt) + turn.durationMs) : null,
      text, model: typeof turn.params?.model === 'string' ? turn.params.model : null,
      ...(typeof client === 'string' ? { clientMessageId: client } : {}),
      items: items.flatMap(item => {
        const phase = status !== 'running' || complete.has(item?.id) || typeof item?.completedAtMs === 'number' ? 'completed' : 'started';
        const event = itemEvent(threadId, item, phase);
        return event ? [event] : [];
      })
    }];
  });
}
