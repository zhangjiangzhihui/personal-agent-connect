import type { DesktopTurn } from '../../contracts/desktop.ts';
import type { Conversation, Item, Thread, Turn } from '../../contracts/records.ts';
import type { Writer } from '../../store/writer.ts';
import { appendItem, type ItemInput } from './items.ts';
import { newTurn, now, previewOf, stored } from './common.ts';

export function reconcileDesktopTurns(tx: Writer, conversation: Conversation, thread: Thread, turns: DesktopTurn[]): void {
  let latest = conversation.activityAt;
  let preview = conversation.preview;
  let lastStatus = conversation.lastTurnStatus;
  let seenPosition = thread.seenPosition;
  for (const native of turns) {
    const startedAt = native.startedAt ?? now();
    const source = native.clientMessageId ? tx.read.item(native.clientMessageId) : null;
    const phoneTurn = source?.kind === 'user' && source.conversationId === conversation.id && source.turnId ? tx.read.turn(source.turnId) : null;
    const own = phoneTurn?.threadId === thread.id && !phoneTurn.nativeTurnId && !phoneTurn.reverted ? phoneTurn : null;
    const prompt = own ? source! : mirrorItem(tx, {
      conversationId: conversation.id, turnId: null, nativeId: `${thread.nativeId}:desktop-prompt:${native.nativeTurnId}`,
      kind: 'user', status: 'completed', data: { text: native.text, attachments: [], from: { kind: 'user' }, delivery: 'started' }
    }, startedAt);
    const items: Item[] = [prompt];
    for (const entry of native.items) {
      const parent = entry.parentNativeId ? tx.read.itemByNativeId(conversation.id, entry.parentNativeId) : null;
      items.push(mirrorItem(tx, { ...entry, conversationId: conversation.id, turnId: null, parentId: parent?.id ?? null }, startedAt));
    }
    if (native.status === 'running') continue;
    const doneAt = native.completedAt ?? startedAt;
    const end: Partial<Turn> = { nativeTurnId: native.nativeTurnId, status: native.status, completedAt: doneAt, failure: null };
    const turn = tx.putTurn(own ? { ...own, ...end } : newTurn(tx, {
      ...end, conversationId: conversation.id, threadId: thread.id, agent: thread.agent, model: native.model ?? thread.model,
      status: native.status, input: { text: native.text, attachments: [] }, from: { kind: 'user' }, userItemId: prompt.id,
      createdAt: startedAt, startedAt, imported: true
    }));
    for (const item of items) {
      if (item.turnId === null) tx.putItem({ ...item, turnId: turn.id });
      seenPosition = Math.max(seenPosition, item.position);
    }
    if (doneAt >= latest) {
      latest = doneAt;
      lastStatus = native.status;
      const answer = items.findLast(item => item.kind === 'assistant' && typeof item.data.text === 'string' && item.data.text.trim());
      if (answer) preview = previewOf(String(answer.data.text));
    }
  }
  if (seenPosition > thread.seenPosition) tx.putThread({ ...thread, seenPosition });
  if (latest !== conversation.activityAt || preview !== conversation.preview || lastStatus !== conversation.lastTurnStatus) {
    tx.putConversation({ ...conversation, activityAt: latest, preview, lastTurnStatus: lastStatus });
  }
}

function mirrorItem(tx: Writer, input: ItemInput, createdAt: string): Item {
  const current = input.nativeId ? tx.read.itemByNativeId(input.conversationId, input.nativeId) : null;
  if (current?.turnId || current?.deleted) return current;
  const data = stored(input.data);
  if (current && current.status === input.status && current.parentId === (input.parentId ?? null)
    && JSON.stringify(current.data) === JSON.stringify(data)) return current;
  const item = current ?? appendItem(tx, { ...input, data });
  return tx.putItem({ ...item, data, createdAt, status: input.status, parentId: input.parentId ?? null,
    completedAt: input.status === 'running' || input.status === 'pending' ? null : item.completedAt ?? now() });
}
