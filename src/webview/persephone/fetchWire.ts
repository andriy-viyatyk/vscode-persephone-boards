// The page half of `persephone.fetch` (contract 2.4), a port of Persephone's `board-shim/fetch-api.ts` over one bridge request.
// DOM-free: the objects it needs from the browser (`Response`, `DOMException`, `Blob`) are injected (`FetchDom`) so this is
// unit-testable. Errors follow the SOURCE, not the contract text: a non-string url is a page-side `TypeError`; every host-validated
// `init` problem is a plain `Error` (the class is lost on Persephone's wire); a wrong-typed body is silently dropped (parity).
// VS Code only: `tor`, `proxy` and `rejectUnauthorized: false` are a page-side `TypeError`.
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS } from '../../network/networkLimits';
import { PERSEPHONE_METHODS, type PersephoneFetchAnswer } from '../../bridge/protocol';
import { base64ToBytes, bytesToBase64, toBytes } from './bytes';
import { toBoardError } from './errors';
import type { BridgeClient } from '../bridgeClient';

/** The browser objects `persephone.fetch` needs. */
export interface FetchDom {
  createResponse(head: { status: number; statusText: string; headers: Record<string, string> }, body: Uint8Array | null): unknown;
  /** `DOMException("The fetch was aborted.", "AbortError")`. */
  createAbortError(): Error;
  isBlob(value: unknown): boolean;
  readBlob(blob: unknown): Promise<ArrayBuffer>;
}

/** The host is given this much longer than the request's own timeout to answer. */
export const ANSWER_GRACE_MS = 5000;
const INIT_KEYS = new Set(['method', 'headers', 'body', 'timeout', 'maxRedirects', 'rejectUnauthorized', 'tor', 'proxy', 'signal']);
/** Statuses a `Response` cannot have a body for. */
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

interface AbortSignalLike {
  aborted: boolean;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

/** The host clamps `timeout` to 1..120000 (default 30000); the page waits that long plus a grace for the answer. */
export function answerTimeoutMs(timeout: unknown): number {
  const clamped = typeof timeout !== 'number' || !Number.isFinite(timeout) ? DEFAULT_TIMEOUT_MS : Math.min(MAX_TIMEOUT_MS, Math.max(1, Math.floor(timeout)));
  return clamped + ANSWER_GRACE_MS;
}

function validateInit(init: unknown): Record<string, unknown> {
  if (init === undefined) {
    return {};
  }
  if (!init || typeof init !== 'object' || Array.isArray(init)) {
    throw new Error('persephone.fetch() init must be an object.');
  }
  const record = init as Record<string, unknown>;
  for (const [key, entry] of Object.entries(record)) {
    if (!INIT_KEYS.has(key)) {
      throw new Error(`persephone.fetch() does not support init.${key}.`);
    }
    if (key === 'tor' && typeof entry !== 'boolean') {
      throw new Error('persephone.fetch() init.tor must be a boolean.');
    }
    if (key === 'proxy' && typeof entry !== 'string') {
      throw new Error('persephone.fetch() init.proxy must be a string.');
    }
  }
  const headers = record.headers;
  if (headers !== undefined && (!headers || typeof headers !== 'object' || Array.isArray(headers) || Object.values(headers).some((header) => typeof header !== 'string'))) {
    throw new Error('persephone.fetch() init.headers must be a string record.');
  }
  for (const [key, unsupported] of [
    ['tor', record.tor === true],
    ['proxy', typeof record.proxy === 'string' && record.proxy !== ''],
    ['rejectUnauthorized', record.rejectUnauthorized === false],
  ] as const) {
    if (unsupported) {
      throw new TypeError(`persephone.fetch() init.${key} is not supported in VS Code.`);
    }
  }
  return record;
}

export function createFetchWire(deps: { client: BridgeClient; dom: FetchDom }): (url: unknown, init?: unknown) => Promise<unknown> {
  const { client, dom } = deps;
  let counter = 0;

  async function boardFetch(url: unknown, init?: unknown): Promise<unknown> {
    if (typeof url !== 'string') {
      throw new TypeError('persephone.fetch() requires a URL string.');
    }
    const options = validateInit(init);
    const signal = options.signal as AbortSignalLike | undefined;
    if (signal?.aborted) {
      throw dom.createAbortError();
    }
    // Body conversion as Persephone: string, Blob, ArrayBuffer and views; any other type is silently dropped.
    const wire: Record<string, unknown> = {};
    for (const key of ['method', 'headers', 'timeout', 'maxRedirects'] as const) {
      if (options[key] !== undefined) {
        wire[key] = options[key];
      }
    }
    const body = options.body;
    if (typeof body === 'string') {
      wire.body = body;
    } else if (dom.isBlob(body)) {
      wire.bodyBase64 = bytesToBase64(new Uint8Array(await dom.readBlob(body)));
    } else {
      const bytes = toBytes(body);
      if (bytes) {
        wire.bodyBase64 = bytesToBase64(bytes);
      }
    }
    if (signal?.aborted) {
      throw dom.createAbortError();
    }
    const id = `f_${++counter}_${Date.now()}`;
    return new Promise<unknown>((resolve, reject) => {
      let done = false;
      const onAbort = (): void => {
        if (done) {
          return;
        }
        done = true;
        client.fire(PERSEPHONE_METHODS.fetchAbort, { id });
        reject(dom.createAbortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      client.request(PERSEPHONE_METHODS.fetch, { id, url, init: wire }, { timeoutMs: answerTimeoutMs(options.timeout) }).then(
        (answer) => {
          if (done) {
            return; // aborted meanwhile: the late answer is swallowed
          }
          done = true;
          signal?.removeEventListener('abort', onAbort);
          try {
            resolve(buildResponse(answer as PersephoneFetchAnswer));
          } catch (error: unknown) {
            reject(toBoardError(error));
          }
        },
        (failure: unknown) => {
          if (done) {
            return;
          }
          done = true;
          signal?.removeEventListener('abort', onAbort);
          reject(toBoardError(failure));
        },
      );
    });
  }

  function buildResponse(answer: PersephoneFetchAnswer): unknown {
    const bytes = typeof answer.body === 'string' ? base64ToBytes(answer.body) : (toBytes(answer.body) ?? new Uint8Array(0));
    // An empty `ArrayBuffer` is a legal body; only the null-body statuses must pass `null`.
    const body = NULL_BODY_STATUSES.has(answer.status) ? null : bytes;
    return dom.createResponse({ status: answer.status, statusText: answer.statusText, headers: answer.headers ?? {} }, body);
  }

  return boardFetch;
}
