// Validation of a `persephone.fetch` payload (untrusted; the page already checked the `init` keys). Reuses the header rules and
// method whitelist of `network.fetch` with plain, named-limit messages. Pure: no `vscode` import.
import { BridgeFailure } from '../bridge/protocol';
import type { NetworkMode } from './fetchErrors';
import { METHODS, parseHeaders, type FetchRequest } from './fetchRequest';
import {
  DEFAULT_TIMEOUT_MS,
  MAX_ID_LENGTH,
  MAX_REDIRECTS,
  MAX_REQUEST_BODY_BYTES,
  MAX_TIMEOUT_MS,
  MAX_URL_LENGTH,
  PERSEPHONE_MAX_RESPONSE_BYTES,
} from './networkLimits';
import { schemeAllowed } from './networkPolicy';

const PREFIX = 'persephone.fetch(): ';

function fail(message: string): never {
  throw new BridgeFailure('invalid-params', PREFIX + message);
}

/** The `timeout` of a call: a finite number clamped to 1..120000, anything else the default. */
export function clampTimeout(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.min(MAX_TIMEOUT_MS, Math.max(1, Math.floor(raw)));
}

/** `maxRedirects`: an integer 0..5 (larger clamped to 5), anything else (negative, fractional, not a number) 5. */
export function clampRedirects(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    return MAX_REDIRECTS;
  }
  return Math.min(MAX_REDIRECTS, raw);
}

export function parsePersephoneFetchRequest(params: unknown, mode: NetworkMode): FetchRequest {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    fail('payload must be an object.');
  }
  const raw = params as Record<string, unknown>;
  if (typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > MAX_ID_LENGTH) {
    fail('id must be a non-empty string.');
  }
  if (typeof raw.url !== 'string' || raw.url.length === 0 || raw.url.length > MAX_URL_LENGTH) {
    fail(`url must be a string of at most ${MAX_URL_LENGTH} characters.`);
  }
  let url: URL;
  try {
    url = new URL(raw.url);
  } catch {
    fail('url is not a valid absolute URL.');
  }
  if (!schemeAllowed(mode, url.protocol)) {
    fail('only http: and https: URLs are allowed (VS Code limit).');
  }
  if (url.username !== '' || url.password !== '') {
    fail('credentials in the URL are not allowed; use an authorization header (VS Code limit).');
  }
  const init = raw.init === undefined || raw.init === null ? {} : raw.init;
  if (typeof init !== 'object' || Array.isArray(init)) {
    fail('init must be an object.');
  }
  const options = init as Record<string, unknown>;
  const method = options.method === undefined ? 'GET' : typeof options.method === 'string' ? options.method.toUpperCase() : fail('init.method must be a string.');
  if (!METHODS.has(method)) {
    fail('init.method must be one of GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS (VS Code limit).');
  }
  let headers: Record<string, string>;
  try {
    headers = parseHeaders(options.headers);
  } catch (error) {
    fail(`${error instanceof Error ? error.message : String(error)} (VS Code limit).`);
  }
  let body: Buffer | undefined;
  if (typeof options.body === 'string') {
    body = Buffer.from(options.body, 'utf8');
  } else if (typeof options.bodyBase64 === 'string') {
    body = Buffer.from(options.bodyBase64, 'base64');
  }
  if (body !== undefined) {
    if (method === 'GET' || method === 'HEAD') {
      fail(`${method} requests cannot have a body.`);
    }
    if (body.length > MAX_REQUEST_BODY_BYTES) {
      fail(`the request body is larger than ${MAX_REQUEST_BODY_BYTES} bytes (VS Code limit).`);
    }
  }
  return {
    id: raw.id,
    url,
    method,
    headers,
    body,
    timeoutMs: clampTimeout(options.timeout),
    maxBytes: PERSEPHONE_MAX_RESPONSE_BYTES,
    maxRedirects: clampRedirects(options.maxRedirects),
  };
}
