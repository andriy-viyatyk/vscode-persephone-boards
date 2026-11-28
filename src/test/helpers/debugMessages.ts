// Builders for `board-debug` messages in tests.
import { DEBUG_CHANNEL, DEBUG_PROTOCOL_VERSION, type WireEntry } from '../../debug/debugProtocol';

export const hello = (load: string) => ({ channel: DEBUG_CHANNEL, v: DEBUG_PROTOCOL_VERSION, type: 'hello', load });

export const wireEntry = (text: string, extra: Partial<WireEntry> = {}): WireEntry => ({ t: 1, kind: 'console', level: 'log', text, ...extra });

export const entries = (load: string, list: WireEntry[], suppressed?: number) => ({
  channel: DEBUG_CHANNEL,
  v: DEBUG_PROTOCOL_VERSION,
  type: 'entries',
  load,
  entries: list,
  ...(suppressed ? { suppressed } : {}),
});

export const answer = (load: string, id: number, result: unknown) => ({
  channel: DEBUG_CHANNEL,
  v: DEBUG_PROTOCOL_VERSION,
  type: 'answer',
  load,
  id,
  ok: true,
  result,
});
