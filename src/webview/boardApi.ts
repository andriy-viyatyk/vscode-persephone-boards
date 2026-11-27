// Builds the board-facing API from the boot context, the RPC client and a theme source. DOM-free.
import {
  BRIDGE_API_VERSION,
  DOCUMENT_CHANGE_EVENT,
  DOCUMENT_DIRTY_EVENT,
  isBoardFeature,
  isThemeKind,
  type BoardApi,
  type BoardDocument,
  type BoardDocumentChange,
  type BoardDocumentInfo,
  type BoardFeature,
  type BoardState,
  type BoardTheme,
  type BootContext,
  type JsonValue,
  type ThemeKind,
} from '../bridge/protocol';
import type { BridgeClient } from './bridgeClient';

/** The one global name (a board's own top-level `const board` must not collide). */
export const BOARD_API_GLOBAL = 'boardApi';

/** Where the current kind is read from (the body class in the browser) and when it may have changed. */
export interface ThemeSource {
  current(): ThemeKind | undefined;
  subscribe(onMaybeChanged: () => void): () => void;
}

export const FALLBACK_BOOT: BootContext = { v: 1, version: BRIDGE_API_VERSION, features: [], themeKind: 'dark' };

/** Parse the host-written boot meta content; undefined when missing or invalid. */
export function parseBootContext(content: string | null | undefined): BootContext | undefined {
  if (!content) {
    return undefined;
  }
  try {
    const raw = JSON.parse(content) as Record<string, unknown>;
    if (raw.v !== 1 || typeof raw.version !== 'string' || !Array.isArray(raw.features) || !isThemeKind(raw.themeKind)) {
      return undefined;
    }
    return { v: 1, version: raw.version, features: raw.features.filter(isBoardFeature), themeKind: raw.themeKind };
  } catch {
    return undefined;
  }
}

function createTheme(boot: BootContext, source: ThemeSource): BoardTheme {
  let last: ThemeKind = source.current() ?? boot.themeKind;
  const callbacks = new Set<(kind: ThemeKind) => void>();
  let unsubscribeSource: (() => void) | undefined;

  const read = (): ThemeKind => {
    const kind = source.current();
    if (kind) {
      last = kind;
    }
    return last;
  };
  const check = (): void => {
    const before = last;
    const now = read();
    if (now !== before) {
      for (const callback of [...callbacks]) {
        callback(now);
      }
    }
  };

  return Object.freeze({
    get kind(): ThemeKind {
      return read();
    },
    onChange(callback: (kind: ThemeKind) => void): () => void {
      callbacks.add(callback);
      unsubscribeSource ??= source.subscribe(check);
      callback(read());
      return () => {
        callbacks.delete(callback);
        if (callbacks.size === 0) {
          unsubscribeSource?.();
          unsubscribeSource = undefined;
        }
      };
    },
  });
}

function createState(client: BridgeClient): BoardState {
  return Object.freeze({
    async get(key: string): Promise<JsonValue | undefined> {
      const result = (await client.request('state.get', { key })) as { found: boolean; value?: JsonValue };
      return result.found ? result.value : undefined;
    },
    async set(key: string, value: JsonValue): Promise<void> {
      await client.request('state.set', { key, value });
    },
    async delete(key: string): Promise<boolean> {
      return ((await client.request('state.delete', { key })) as { existed: boolean }).existed;
    },
    async keys(): Promise<string[]> {
      return ((await client.request('state.keys', {})) as { keys: string[] }).keys;
    },
  });
}

function parseChange(data: unknown): BoardDocumentChange | undefined {
  if (!data || typeof data !== 'object') {
    return undefined;
  }
  const raw = data as Record<string, unknown>;
  if (typeof raw.version !== 'number' || (raw.reason !== 'edit' && raw.reason !== 'undo' && raw.reason !== 'redo')) {
    return undefined;
  }
  const change: BoardDocumentChange = { version: raw.version, reason: raw.reason };
  if (raw.tooLarge === true) {
    change.tooLarge = true;
  } else if (typeof raw.text === 'string') {
    change.text = raw.text;
  } else {
    return undefined;
  }
  return change;
}

function createDocument(client: BridgeClient): BoardDocument {
  return Object.freeze({
    async info(): Promise<BoardDocumentInfo> {
      return (await client.request('document.info', {})) as BoardDocumentInfo;
    },
    async getText(): Promise<string> {
      return ((await client.request('document.getText', {})) as { text: string }).text;
    },
    async setText(text: string): Promise<{ changed: boolean; version: number }> {
      return (await client.request('document.setText', { text })) as { changed: boolean; version: number };
    },
    async save(): Promise<boolean> {
      return ((await client.request('document.save', {})) as { saved: boolean }).saved;
    },
    onChange(callback: (change: BoardDocumentChange) => void): () => void {
      return client.onEvent(DOCUMENT_CHANGE_EVENT, (data) => {
        const change = parseChange(data);
        if (change) {
          callback(change);
        }
      });
    },
    onDirtyChange(callback: (isDirty: boolean) => void): () => void {
      return client.onEvent(DOCUMENT_DIRTY_EVENT, (data) => {
        const isDirty = (data as { isDirty?: unknown } | null | undefined)?.isDirty;
        if (typeof isDirty === 'boolean') {
          callback(isDirty);
        }
      });
    },
  });
}

/** Members exist only for features in the boot list; `has()` mirrors that. */
export function createBoardApi(options: { boot: BootContext; client: BridgeClient; theme: ThemeSource }): BoardApi {
  const features: readonly BoardFeature[] = Object.freeze([...options.boot.features]);
  const api: { -readonly [K in keyof BoardApi]: BoardApi[K] } = {
    version: options.boot.version,
    host: 'vscode',
    features,
    has: (feature: string) => (features as readonly string[]).includes(feature),
  };
  if (features.includes('theme')) {
    api.theme = createTheme(options.boot, options.theme);
  }
  if (features.includes('state')) {
    api.state = createState(options.client);
  }
  if (features.includes('document')) {
    api.document = createDocument(options.client);
  }
  return Object.freeze(api);
}
