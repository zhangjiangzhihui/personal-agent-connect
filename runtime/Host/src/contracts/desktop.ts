import type { HistoryTurn } from './agents.ts';

export interface DesktopTurn extends Omit<HistoryTurn, 'nativeTurnId' | 'status'> {
  nativeTurnId: string;
  status: HistoryTurn['status'] | 'running';
  clientMessageId?: string;
}

/// A read-only subscription to one native conversation.
export interface DesktopObservation {
  turns(): DesktopTurn[];
  onChange(listener: () => void): void;
  onClose(listener: () => void): void;
  close(): void;
}
