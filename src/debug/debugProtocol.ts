// The `board-debug` wire: what a board page reports and what the host asks of it. Pure and shared by the host and
// webview bundles: no `vscode` import. Separate from the `board` bridge channel, which does not change.

export const DEBUG_CHANNEL = 'board-debug';
export const DEBUG_PROTOCOL_VERSION = 1;

export const ENTRY_KINDS = ['console', 'error', 'rejection', 'csp', 'resource'] as const;
export type WireEntryKind = (typeof ENTRY_KINDS)[number];

export const LEVELS = ['debug', 'log', 'info', 'warn', 'error'] as const;
export type DebugLevel = (typeof LEVELS)[number];

/** DevTools grouping: `log` and `info` share a rank. */
export const LEVEL_RANK: Readonly<Record<DebugLevel, number>> = { debug: 0, log: 1, info: 1, warn: 2, error: 3 };

/** Caps of the three guards (page batcher, parser, host buffer); the host trusts none of the page's limits. */
export const MAX_TEXT_CHARS = 4000;
export const MAX_STACK_CHARS = 4000;
export const MAX_URL_CHARS = 500;
export const MAX_ENTRIES_PER_MESSAGE = 100;
export const MAX_BATCH_ENTRIES = 50;
export const MAX_BATCH_CHARS = 64 * 1024;
export const MAX_LOAD_ID_CHARS = 64;
export const MAX_COMMAND_CHARS = 64;

export interface WireSource {
  url: string;
  line: number;
  col: number;
}

export interface WireEntry {
  /** Epoch ms on the page. */
  t: number;
  kind: WireEntryKind;
  level: DebugLevel;
  text: string;
  stack?: string;
  source?: WireSource;
  /** Count of coalesced duplicates (including the first). */
  repeat?: number;
}

export interface DebugErrorInfo {
  code: string;
  message: string;
}

interface Envelope {
  channel: typeof DEBUG_CHANNEL;
  v: typeof DEBUG_PROTOCOL_VERSION;
}

export type PageMessage =
  | (Envelope & { type: 'hello'; load: string })
  | (Envelope & { type: 'entries'; load: string; entries: WireEntry[]; suppressed?: number })
  | (Envelope & { type: 'answer'; load: string; id: number; ok: true; result: unknown })
  | (Envelope & { type: 'answer'; load: string; id: number; ok: false; error: DebugErrorInfo })
  | (Envelope & { type: 'app'; load: string; event: AppEvent; data: unknown });

/** What a page says about its exposed model (`persephone.aiVision`, US-043): a registration or a note for the agent. */
export const APP_EVENTS = ['register', 'notify'] as const;
export type AppEvent = (typeof APP_EVENTS)[number];

export interface HostCommand extends Envelope {
  type: 'command';
  id: number;
  command: string;
  args?: unknown;
}

export type DebugAnswer = { ok: true; result: unknown } | { ok: false; error: DebugErrorInfo };

/** Cuts `text` to `max` characters, appending how many were dropped. */
export function clampText(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, max)}... (+${text.length - max} chars)`;
}

export function isDebugEnvelope(value: unknown): value is Envelope & Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return record.channel === DEBUG_CHANNEL && record.v === DEBUG_PROTOCOL_VERSION;
}

function isLevel(value: unknown): value is DebugLevel {
  return typeof value === 'string' && (LEVELS as readonly string[]).includes(value);
}

function isKind(value: unknown): value is WireEntryKind {
  return typeof value === 'string' && (ENTRY_KINDS as readonly string[]).includes(value);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseSource(value: unknown): WireSource | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { url, line, col } = value as Record<string, unknown>;
  if (typeof url !== 'string' || !finiteNumber(line) || !finiteNumber(col)) {
    return undefined;
  }
  return { url: clampText(url, MAX_URL_CHARS), line, col };
}

/** Validates one entry and re-applies the caps; `undefined` when the shape is wrong. */
export function parseWireEntry(raw: unknown): WireEntry | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const { t, kind, level, text, stack, source, repeat } = raw as Record<string, unknown>;
  if (!finiteNumber(t) || !isKind(kind) || !isLevel(level) || typeof text !== 'string') {
    return undefined;
  }
  if (stack !== undefined && typeof stack !== 'string') {
    return undefined;
  }
  const entry: WireEntry = { t, kind, level, text: clampText(text, MAX_TEXT_CHARS) };
  if (stack !== undefined) {
    entry.stack = clampText(stack, MAX_STACK_CHARS);
  }
  const parsedSource = parseSource(source);
  if (parsedSource) {
    entry.source = parsedSource;
  }
  if (finiteNumber(repeat) && repeat > 1) {
    entry.repeat = Math.floor(repeat);
  }
  return entry;
}

function parseLoad(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_LOAD_ID_CHARS ? value : undefined;
}

/** Validates a raw message from the page; `undefined` for anything that is not a well-formed debug message. */
export function parsePageMessage(raw: unknown): PageMessage | undefined {
  if (!isDebugEnvelope(raw)) {
    return undefined;
  }
  const load = parseLoad(raw.load);
  if (load === undefined) {
    return undefined;
  }
  const base = { channel: DEBUG_CHANNEL, v: DEBUG_PROTOCOL_VERSION } as const;
  switch (raw.type) {
    case 'hello':
      return { ...base, type: 'hello', load };
    case 'entries': {
      if (!Array.isArray(raw.entries) || raw.entries.length > MAX_ENTRIES_PER_MESSAGE) {
        return undefined;
      }
      const entries: WireEntry[] = [];
      for (const item of raw.entries) {
        const entry = parseWireEntry(item);
        if (!entry) {
          return undefined;
        }
        entries.push(entry);
      }
      const message: PageMessage = { ...base, type: 'entries', load, entries };
      if (finiteNumber(raw.suppressed) && raw.suppressed > 0) {
        message.suppressed = Math.floor(raw.suppressed);
      }
      return message;
    }
    case 'answer': {
      if (!finiteNumber(raw.id)) {
        return undefined;
      }
      if (raw.ok === true) {
        return { ...base, type: 'answer', load, id: raw.id, ok: true, result: raw.result };
      }
      if (raw.ok === false && typeof raw.error === 'object' && raw.error !== null) {
        const { code, message } = raw.error as Record<string, unknown>;
        if (typeof code === 'string' && typeof message === 'string') {
          return {
            ...base,
            type: 'answer',
            load,
            id: raw.id,
            ok: false,
            error: { code: clampText(code, MAX_COMMAND_CHARS), message: clampText(message, MAX_TEXT_CHARS) },
          };
        }
      }
      return undefined;
    }
    case 'app': {
      const event = (APP_EVENTS as readonly unknown[]).includes(raw.event) ? (raw.event as AppEvent) : undefined;
      if (event === undefined) {
        return undefined;
      }
      return { ...base, type: 'app', load, event, data: raw.data };
    }
    default:
      return undefined;
  }
}
