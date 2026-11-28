// `persephone.storage.*`, `persephone.pageState.*` and `persephone.clipboard.writeText` (contract 2.1), the same
// grouping as Persephone's `board-shim/storage-api.ts`. DOM-free.
//
// `storage` validates in the page with the same pure validator the host runs: a postMessage cannot carry `NaN`,
// `undefined` properties or a `Date` intact, so the host alone could never raise Persephone's messages. Every failure
// is a plain `Error` (Persephone's `TypeError`/`RangeError` lose their class on the wire). `pageState` lives in the
// webview state (per page, survives a reload and a window restart, gone with the page).
import { validateStateKey, validateStateValue } from '../../bridge/jsonLimits';
import { PERSEPHONE_METHODS, type JsonValue } from '../../bridge/protocol';
import { toBoardError } from './errors';
import type { PersephoneFragment } from './types';

const PAGE_STATE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}(?![\s\S])/;
const PAGE_STATE_MAX_BYTES = 10 * 1024 * 1024;

/** Page-side `TypeError` (the class survives: no wire in between). U+2013 in the message is Persephone's. */
export function validatePageStateKey(key: unknown): asserts key is string {
  if (typeof key !== 'string' || !PAGE_STATE_KEY_PATTERN.test(key)) {
    throw new TypeError('Board page-state keys must be 1–32 ASCII characters matching [A-Za-z0-9][A-Za-z0-9._-]*.');
  }
}

export function validatePageStateValue(value: unknown): asserts value is string {
  if (typeof value !== 'string') {
    throw new TypeError('Board page-state values must be strings.');
  }
  if (new TextEncoder().encode(value).byteLength > PAGE_STATE_MAX_BYTES) {
    throw new RangeError('Board page-state values cannot exceed 10 MiB in UTF-8.');
  }
}

export const createStorageApi: PersephoneFragment = ({ client, state }) => {
  /** Runs `task` as a promise so that a throw rejects instead of escaping; failures become board errors. */
  const guarded = <T>(task: () => Promise<T> | T): Promise<T> =>
    new Promise<T>((resolve) => resolve(task())).catch((failure: unknown) => {
      throw toBoardError(failure);
    });
  // Page-state failures keep their class (TypeError/RangeError are page-side by contract).
  const pageGuarded = <T>(task: () => T): Promise<T> => {
    try {
      return Promise.resolve(task());
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  };
  return {
    api: {
      storage: {
        get: (key: string): Promise<JsonValue | undefined> =>
          guarded(async () => {
            validateStateKey(key);
            const result = (await client.request('state.get', { key })) as { found?: boolean; value?: JsonValue };
            return result.found ? result.value : undefined;
          }),
        set: (key: string, value: JsonValue): Promise<void> =>
          guarded(async () => {
            validateStateKey(key);
            validateStateValue(value);
            await client.request('state.set', { key, value });
          }),
        delete: (key: string): Promise<boolean> =>
          guarded(async () => {
            validateStateKey(key);
            const result = (await client.request('state.delete', { key })) as { existed?: boolean };
            return result.existed === true;
          }),
        keys: (): Promise<string[]> =>
          guarded(async () => {
            const result = (await client.request('state.keys')) as { keys?: string[] };
            return Array.isArray(result.keys) ? result.keys : [];
          }),
      },
      pageState: {
        get: (key: string): Promise<string | undefined> =>
          pageGuarded(() => {
            validatePageStateKey(key);
            const value = state.read(key);
            if (value !== undefined && typeof value !== 'string') {
              throw new Error('Malformed persephone.pageState.get() response.');
            }
            return value;
          }),
        set: (key: string, value: string): Promise<void> =>
          pageGuarded(() => {
            validatePageStateKey(key);
            validatePageStateValue(value);
            state.write(key, value);
          }),
        remove: (key: string): Promise<void> =>
          pageGuarded(() => {
            validatePageStateKey(key);
            state.remove(key);
          }),
      },
      clipboard: {
        writeText: (text: string): Promise<void> =>
          guarded(async () => {
            await client.request(PERSEPHONE_METHODS.clipboardWriteText, { text });
          }),
      },
    },
  };
};
