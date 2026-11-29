// Fakes for the `window.persephone` fragment tests: a bridge client over a recording sink and a controllable theme.
import { fallbackPersephoneBoot } from '../../../bridge/persephoneBoot';
import { P_COLORS, fallbackFor } from '../../../theme/pThemeContract';
import { BridgeClient } from '../../../webview/bridgeClient';
import type { ChromeSnapshot } from '../../../webview/persephone/chrome/chromeState';
import type { FetchDom } from '../../../webview/persephone/fetchWire';
import type { AiVisionPageLib, AppChannel } from '../../../webview/persephone/types';
import type { ChromeActionSinks, ChromePort, PageStatePort, PersephoneDeps, ThemeResolver, ThemeSnapshot } from '../../../webview/persephone/types';

export interface PostedRequest {
  id: number;
  method: string;
  params?: unknown;
}

export function makeClient(timeoutMs = 50) {
  const posted: PostedRequest[] = [];
  const client = new BridgeClient({ postMessage: (message) => posted.push(message as PostedRequest) }, timeoutMs);
  const envelope = { channel: 'board', v: 1 };
  return {
    client,
    posted,
    respond: (id: number, result?: unknown) => client.handleMessage({ ...envelope, id, result }),
    fail: (id: number, code: string, message: string, boardCode?: string) =>
      client.handleMessage({ ...envelope, id, error: { code, message, ...(boardCode === undefined ? {} : { boardCode }) } }),
    event: (event: string, data?: unknown) => client.handleMessage({ ...envelope, event, data }),
  };
}

export class FakeState implements PageStatePort {
  readonly entries = new Map<string, unknown>();
  read(key: string): unknown {
    return this.entries.get(key);
  }
  write(key: string, value: string): void {
    this.entries.set(key, value);
  }
  remove(key: string): void {
    this.entries.delete(key);
  }
}

export function snapshotFor(kind: 'dark' | 'light', id = 'theme'): ThemeSnapshot {
  const vars: Record<string, string> = {};
  for (const record of P_COLORS) {
    vars[record.name] = fallbackFor(record.name, kind);
  }
  return { id, isDark: kind === 'dark', vars };
}

export class FakeTheme implements ThemeResolver {
  snapshot: ThemeSnapshot = snapshotFor('dark');
  applied: Record<string, string>[] = [];
  private callbacks = new Set<() => void>();
  resolve(): ThemeSnapshot {
    return { ...this.snapshot, vars: { ...this.snapshot.vars } };
  }
  subscribe(callback: () => void): () => void {
    this.callbacks.add(callback);
    return () => this.callbacks.delete(callback);
  }
  apply(vars: Record<string, string>): void {
    this.applied.push(vars);
  }
  /** Replaces the snapshot and notifies, like an observer firing. */
  change(next: ThemeSnapshot): void {
    this.snapshot = next;
    this.trigger();
  }
  trigger(): void {
    [...this.callbacks].forEach((callback) => callback());
  }
}

/** A DOM-free `FetchDom`: the "response" is a plain record, the abort error a named `Error`. */
export function makeFetchDom(): FetchDom {
  return {
    createResponse: (head, body) => ({ ...head, body }),
    createAbortError: () => Object.assign(new Error('The fetch was aborted.'), { name: 'AbortError' }),
    isBlob: (value) => typeof value === 'object' && value !== null && (value as { __blob?: boolean }).__blob === true,
    readBlob: (blob) => Promise.resolve((blob as { bytes: Uint8Array }).bytes.slice().buffer),
  };
}

/** A channel that records what the page emits and the commands it registered. */
export class FakeAppChannel implements AppChannel {
  readonly emitted: { event: 'register' | 'notify'; data: unknown }[] = [];
  readonly handlers = new Map<string, (args: unknown) => unknown | Promise<unknown>>();
  emit(event: 'register' | 'notify', data: unknown): void {
    this.emitted.push({ event, data });
  }
  handle(command: string, handler: (args: unknown) => unknown | Promise<unknown>): void {
    if (this.handlers.has(command)) {
      throw new Error(`The debug command "${command}" is already taken.`);
    }
    this.handlers.set(command, handler);
  }
}

/** For fragment tests that never touch `aiVision`: every call fails loudly. */
export const UNUSED_AI_VISION_LIB: AiVisionPageLib = {
  AI_VISION_SCHEMA_VERSION: 1,
  expose: () => {
    throw new Error('aiVision lib not provided');
  },
  createElements: () => {
    throw new Error('aiVision lib not provided');
  },
  highlightElement: undefined,
};

/** Records every snapshot the chrome fragment renders and keeps the action sinks, so a test can play the user. */
export class FakeChromePort implements ChromePort {
  readonly snapshots: ChromeSnapshot[] = [];
  sinks: ChromeActionSinks | undefined;
  render(snapshot: ChromeSnapshot): void {
    this.snapshots.push(snapshot);
  }
  setActions(sinks: ChromeActionSinks): void {
    this.sinks = sinks;
  }
  get last(): ChromeSnapshot | undefined {
    return this.snapshots[this.snapshots.length - 1];
  }
}

export function makeDeps(overrides: Partial<PersephoneDeps> = {}) {
  const transport = makeClient();
  const state = new FakeState();
  const theme = new FakeTheme();
  const chrome = new FakeChromePort();
  const deps: PersephoneDeps = {
    client: transport.client,
    boot: fallbackPersephoneBoot('dark'),
    state,
    theme,
    whenHandshake: () => Promise.resolve({ contentHost: false, visible: false, busy: false }),
    fetchDom: makeFetchDom(),
    chrome,
    log: { error: () => undefined, warn: () => undefined },
    aiVision: { lib: UNUSED_AI_VISION_LIB, channel: new FakeAppChannel() },
    ...overrides,
  };
  return { deps, transport, state, theme, chrome };
}
