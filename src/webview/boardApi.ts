// Builds the board-facing API from the boot context, the RPC client and a theme source. DOM-free.
import {
  BRIDGE_API_VERSION,
  DOCUMENT_CHANGE_EVENT,
  DOCUMENT_DIRTY_EVENT,
  EXECUTE_EXIT_EVENT,
  EXECUTE_OUTPUT_EVENT,
  FS_CHANGE_EVENT,
  SETTINGS_CHANGE_EVENT,
  isBoardFeature,
  isThemeKind,
  type BoardApi,
  type BoardDocument,
  type BoardDocumentChange,
  type BoardDocumentInfo,
  type BoardExecute,
  type BoardExecuteInfo,
  type BoardExecuteOptions,
  type BoardExecuteResult,
  type BoardExecuteRun,
  type BoardFeature,
  type BoardFs,
  type BoardFsChange,
  type BoardFsChangeBatch,
  type BoardFsEntry,
  type BoardFsFindOptions,
  type BoardFsOpenOptions,
  type BoardFsInfo,
  type BoardFsStat,
  type BoardNetwork,
  type BoardNetworkFetchInit,
  type BoardNetworkFetchParams,
  type BoardNetworkHostResponse,
  type BoardNetworkInfo,
  type BoardNetworkResponse,
  type BoardSettings,
  type BoardSettingValue,
  type BoardState,
  type BoardTheme,
  type BootContext,
  type JsonValue,
  type ThemeKind,
} from '../bridge/protocol';
import { BoardBridgeError, type BridgeClient } from './bridgeClient';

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

function parseSettingsChanges(data: unknown): { id: string; value: BoardSettingValue }[] | undefined {
  const changes = (data as { changes?: unknown } | null | undefined)?.changes;
  if (!Array.isArray(changes)) {
    return undefined;
  }
  const out: { id: string; value: BoardSettingValue }[] = [];
  for (const item of changes as unknown[]) {
    const change = item as { id?: unknown; value?: unknown } | null;
    if (
      !change ||
      typeof change.id !== 'string' ||
      !(typeof change.value === 'boolean' || typeof change.value === 'string' || (typeof change.value === 'number' && Number.isFinite(change.value)))
    ) {
      return undefined;
    }
    out.push({ id: change.id, value: change.value });
  }
  return out;
}

function createSettings(client: BridgeClient): BoardSettings {
  return Object.freeze({
    async getAll(): Promise<Record<string, BoardSettingValue>> {
      return ((await client.request('settings.getAll', {})) as { values: Record<string, BoardSettingValue> }).values;
    },
    async get(id: string): Promise<BoardSettingValue> {
      return ((await client.request('settings.get', { id })) as { value: BoardSettingValue }).value;
    },
    async set(id: string, value: BoardSettingValue): Promise<void> {
      await client.request('settings.set', { id, value });
    },
    // The client subscription exists only while a callback is registered (client.onEvent returns its unsubscribe).
    onChange(callback: (change: { id: string; value: BoardSettingValue }) => void): () => void {
      return client.onEvent(SETTINGS_CHANGE_EVENT, (data) => {
        for (const change of parseSettingsChanges(data) ?? []) {
          callback(change);
        }
      });
    },
    async openPage(): Promise<void> {
      await client.request('settings.openPage', {});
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

function parseChangeBatch(data: unknown): { watchId: string; batch: BoardFsChangeBatch } | undefined {
  if (!data || typeof data !== 'object') {
    return undefined;
  }
  const raw = data as Record<string, unknown>;
  if (typeof raw.watchId !== 'string' || typeof raw.overflow !== 'boolean' || !Array.isArray(raw.changes)) {
    return undefined;
  }
  const changes: BoardFsChange[] = [];
  for (const item of raw.changes as unknown[]) {
    const change = item as Partial<BoardFsChange> | null;
    if (
      !change ||
      typeof change.path !== 'string' ||
      (change.kind !== 'created' && change.kind !== 'changed' && change.kind !== 'deleted')
    ) {
      return undefined;
    }
    changes.push({ path: change.path, kind: change.kind });
  }
  return { watchId: raw.watchId, batch: { changes, overflow: raw.overflow } };
}

function createFs(client: BridgeClient): BoardFs {
  const watchers = new Map<string, (batch: BoardFsChangeBatch) => void>();
  let unsubscribeEvents: (() => void) | undefined;
  const ensureEvents = (): void => {
    unsubscribeEvents ??= client.onEvent(FS_CHANGE_EVENT, (data) => {
      const parsed = parseChangeBatch(data);
      const callback = parsed ? watchers.get(parsed.watchId) : undefined;
      if (parsed && callback) {
        callback(parsed.batch);
      }
    });
  };
  return Object.freeze({
    async info(): Promise<BoardFsInfo> {
      return (await client.request('fs.info', {})) as BoardFsInfo;
    },
    async stat(path: string): Promise<BoardFsStat | undefined> {
      const result = (await client.request('fs.stat', { path })) as { found: boolean; stat?: BoardFsStat };
      return result.found ? result.stat : undefined;
    },
    async readDirectory(path: string): Promise<BoardFsEntry[]> {
      return ((await client.request('fs.readDirectory', { path })) as { entries: BoardFsEntry[] }).entries;
    },
    async findFiles(pattern: string, options?: BoardFsFindOptions): Promise<{ files: string[]; truncated: boolean }> {
      return (await client.request('fs.findFiles', { pattern, ...options })) as { files: string[]; truncated: boolean };
    },
    async readText(path: string, options?: { maxBytes?: number }): Promise<string> {
      return ((await client.request('fs.readText', { path, ...options })) as { text: string }).text;
    },
    async writeText(path: string, text: string, options?: { createParents?: boolean }): Promise<{ size: number }> {
      return (await client.request('fs.writeText', { path, text, ...options })) as { size: number };
    },
    async openInEditor(path: string, options?: BoardFsOpenOptions): Promise<void> {
      await client.request('fs.openInEditor', { path, ...options });
    },
    async watch(pattern: string, callback: (batch: BoardFsChangeBatch) => void, options?: { base?: string }): Promise<() => void> {
      const { watchId } = (await client.request('fs.watch', { pattern, ...options })) as { watchId: string };
      watchers.set(watchId, callback);
      ensureEvents();
      return () => {
        if (watchers.delete(watchId)) {
          client.request('fs.unwatch', { watchId }).then(undefined, () => undefined);
        }
      };
    },
  });
}

interface RunState {
  onOutput: BoardExecuteOptions['onOutput'];
  collect: boolean;
  stdout: string;
  stderr: string;
  resolve(result: BoardExecuteResult): void;
  reject(error: unknown): void;
  cancelling: Promise<void> | undefined;
}

function parseExecuteResult(raw: unknown): BoardExecuteResult | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const value = raw as Record<string, unknown>;
  if (
    !(value.exitCode === null || typeof value.exitCode === 'number') ||
    !(value.signal === null || typeof value.signal === 'string') ||
    typeof value.timedOut !== 'boolean' ||
    typeof value.cancelled !== 'boolean' ||
    typeof value.stdoutTruncated !== 'boolean' ||
    typeof value.stderrTruncated !== 'boolean' ||
    typeof value.durationMs !== 'number'
  ) {
    return undefined;
  }
  return {
    exitCode: value.exitCode,
    signal: value.signal,
    timedOut: value.timedOut,
    cancelled: value.cancelled,
    stdoutTruncated: value.stdoutTruncated,
    stderrTruncated: value.stderrTruncated,
    durationMs: value.durationMs,
  };
}

function createExecute(client: BridgeClient): BoardExecute {
  const runs = new Map<string, RunState>();
  let nextRun = 1;
  let unsubscribe: (() => void)[] | undefined;
  // One demultiplexer per event name, registered on the first run.
  const ensureEvents = (): void => {
    unsubscribe ??= [
      client.onEvent(EXECUTE_OUTPUT_EVENT, (data) => {
        const raw = data as { id?: unknown; stream?: unknown; text?: unknown } | null | undefined;
        if (!raw || typeof raw.id !== 'string' || (raw.stream !== 'stdout' && raw.stream !== 'stderr') || typeof raw.text !== 'string') {
          return;
        }
        const state = runs.get(raw.id);
        if (!state) {
          return;
        }
        if (state.collect) {
          state[raw.stream] += raw.text;
        }
        try {
          state.onOutput?.({ stream: raw.stream, text: raw.text });
        } catch {
          // A throwing board callback must not stop the other runs' events.
        }
      }),
      client.onEvent(EXECUTE_EXIT_EVENT, (data) => {
        const raw = data as { id?: unknown; result?: unknown } | null | undefined;
        if (!raw || typeof raw.id !== 'string') {
          return;
        }
        const state = runs.get(raw.id);
        const result = parseExecuteResult(raw.result);
        if (!state || !result) {
          return;
        }
        runs.delete(raw.id);
        const final: BoardExecuteResult = state.collect ? { ...result, stdout: state.stdout, stderr: state.stderr } : result;
        state.resolve(Object.freeze(final));
      }),
    ];
  };

  const start = (kind: 'program' | 'node', target: string, args: readonly string[] | undefined, options: BoardExecuteOptions = {}): BoardExecuteRun => {
    ensureEvents();
    const id = `r${nextRun++}`;
    let resolve!: (result: BoardExecuteResult) => void;
    let reject!: (error: unknown) => void;
    const done = new Promise<BoardExecuteResult>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    done.catch(() => undefined); // a board that only listens to onOutput must not get an unhandled rejection
    const state: RunState = { onOutput: options.onOutput, collect: options.collect === true, stdout: '', stderr: '', resolve, reject, cancelling: undefined };
    runs.set(id, state);
    const params: Record<string, unknown> = { id, kind };
    params[kind === 'node' ? 'script' : 'command'] = target;
    const optional: Record<string, unknown> = {
      args,
      shell: options.shell,
      root: options.root,
      cwd: options.cwd,
      env: options.env,
      input: options.input,
      timeoutMs: options.timeoutMs,
    };
    for (const [name, value] of Object.entries(optional)) {
      if (value !== undefined) {
        params[name] = value;
      }
    }
    client.request('execute.run', params).then(undefined, (error: unknown) => {
      if (runs.delete(id)) {
        reject(error);
      }
    });
    return Object.freeze({
      id,
      done,
      cancel(): Promise<void> {
        if (!runs.has(id)) {
          return Promise.resolve();
        }
        state.cancelling ??= client.request('execute.cancel', { id }).then(
          () => undefined,
          () => undefined,
        );
        return state.cancelling;
      },
    });
  };

  return Object.freeze({
    async info(): Promise<BoardExecuteInfo> {
      return (await client.request('execute.info', {})) as BoardExecuteInfo;
    },
    run: (command: string, args?: readonly string[], options?: BoardExecuteOptions) => start('program', command, args, options),
    runNode: (script: string, args?: readonly string[], options?: BoardExecuteOptions) => start('node', script, args, options),
  });
}

const NETWORK_DEFAULT_TIMEOUT_MS = 30_000;
/** The host's own timeout answers first (with a proper `io-error`); this is only the safety net. */
const NETWORK_ANSWER_SLACK_MS = 5_000;

function abortError(): Error {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function parseNetworkResponse(raw: unknown): BoardNetworkHostResponse {
  const value = raw as Record<string, unknown> | null | undefined;
  if (
    !value ||
    typeof value.status !== 'number' ||
    typeof value.statusText !== 'string' ||
    typeof value.url !== 'string' ||
    typeof value.redirected !== 'boolean' ||
    typeof value.body !== 'string' ||
    !value.headers ||
    typeof value.headers !== 'object'
  ) {
    throw new BoardBridgeError('internal', 'unexpected network.fetch answer');
  }
  return {
    status: value.status,
    statusText: value.statusText,
    headers: value.headers as Record<string, string>,
    url: value.url,
    redirected: value.redirected,
    body: value.body,
  };
}

function createNetwork(client: BridgeClient): BoardNetwork {
  let nextRequest = 1;
  return Object.freeze({
    async info(): Promise<BoardNetworkInfo> {
      return (await client.request('network.info', {})) as BoardNetworkInfo;
    },
    fetch(url: string, init: BoardNetworkFetchInit = {}): Promise<BoardNetworkResponse> {
      const { signal } = init;
      if (signal?.aborted) {
        return Promise.reject(abortError());
      }
      const id = `n${nextRequest++}`;
      const headers: Record<string, string> = { ...init.headers };
      let body: string | undefined;
      if (typeof init.body === 'string') {
        body = init.body;
      } else if (init.body !== undefined) {
        body = JSON.stringify(init.body);
        if (!Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
          headers['content-type'] = 'application/json';
        }
      }
      const params: Record<string, unknown> = { id, url };
      const optional: Record<string, unknown> = {
        method: init.method,
        headers: init.headers !== undefined || body !== undefined ? headers : undefined,
        body,
        timeoutMs: init.timeoutMs,
        maxBytes: init.maxBytes,
      };
      for (const [name, value] of Object.entries(optional)) {
        if (value !== undefined) {
          params[name] = value;
        }
      }
      const answerTimeout = (typeof init.timeoutMs === 'number' ? init.timeoutMs : NETWORK_DEFAULT_TIMEOUT_MS) + NETWORK_ANSWER_SLACK_MS;
      return new Promise<BoardNetworkResponse>((resolve, reject) => {
        const onAbort = (): void => {
          client.request('network.cancel', { id }).then(undefined, () => undefined);
          reject(abortError());
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        client.request('network.fetch', params as unknown as BoardNetworkFetchParams, { timeoutMs: answerTimeout }).then(
          (raw) => {
            signal?.removeEventListener('abort', onAbort);
            try {
              const host = parseNetworkResponse(raw);
              resolve(
                Object.freeze({
                  ...host,
                  ok: host.status >= 200 && host.status <= 299,
                  text: () => host.body,
                  json: () => JSON.parse(host.body) as unknown,
                }),
              );
            } catch (error) {
              reject(error);
            }
          },
          (error: unknown) => {
            signal?.removeEventListener('abort', onAbort);
            reject(error);
          },
        );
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
  if (features.includes('settings')) {
    api.settings = createSettings(options.client);
  }
  if (features.includes('document')) {
    api.document = createDocument(options.client);
  }
  if (features.includes('fs')) {
    api.fs = createFs(options.client);
  }
  if (features.includes('execute')) {
    api.execute = createExecute(options.client);
  }
  if (features.includes('network')) {
    api.network = createNetwork(options.client);
  }
  return Object.freeze(api);
}
