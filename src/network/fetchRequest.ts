// Validation of `network.fetch` params (untrusted). Throws `BridgeFailure('invalid-params')`. No `vscode` import.
import { BridgeFailure } from '../bridge/protocol';
import type { NetworkMode } from './fetchErrors';
import {
  DEFAULT_TIMEOUT_MS,
  MAX_HEADER_VALUE,
  MAX_HEADERS,
  MAX_ID_LENGTH,
  MAX_REQUEST_BODY_BYTES,
  MAX_RESPONSE_BYTES,
  MAX_TIMEOUT_MS,
  MAX_URL_LENGTH,
} from './networkLimits';
import { schemeAllowed } from './networkPolicy';

export interface FetchRequest {
  id: string;
  url: URL;
  method: string;
  /** Lower-cased names. */
  headers: Record<string, string>;
  body: Buffer | undefined;
  timeoutMs: number;
  maxBytes: number;
  /** Redirect hops followed at most (default `MAX_REDIRECTS`; `window.persephone.fetch` lowers it). */
  maxRedirects?: number;
}

export const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const REFUSED_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'expect',
  'keep-alive',
  'proxy-authorization',
  'proxy-connection',
  'accept-encoding',
  'cookie',
  'cookie2',
  'origin',
  'referer',
  'date',
]);
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const BAD_VALUE = /[^\t\x20-\x7e\x80-\xff]/;

function fail(message: string): never {
  throw new BridgeFailure('invalid-params', message);
}

export function parseHeaders(raw: unknown): Record<string, string> {
  if (raw === undefined) {
    return {};
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('headers must be an object of strings');
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > MAX_HEADERS) {
    fail(`at most ${MAX_HEADERS} headers`);
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of entries) {
    if (!TOKEN.test(name)) {
      fail(`invalid header name "${name.slice(0, 40)}"`);
    }
    const lower = name.toLowerCase();
    if (REFUSED_HEADERS.has(lower) || lower.startsWith('sec-')) {
      fail(`header "${lower}" cannot be set`);
    }
    if (typeof value !== 'string') {
      fail(`header "${lower}" must be a string`);
    }
    if (value.length > MAX_HEADER_VALUE || BAD_VALUE.test(value)) {
      fail(`header "${lower}" has an invalid value`);
    }
    if (Object.prototype.hasOwnProperty.call(headers, lower)) {
      fail(`header "${lower}" is given twice`);
    }
    headers[lower] = value;
  }
  return headers;
}

function boundedInt(raw: unknown, name: string, max: number, fallback: number): number {
  if (raw === undefined) {
    return fallback;
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > max) {
    fail(`${name} must be an integer from 1 to ${max}`);
  }
  return raw;
}

export function parseFetchRequest(params: unknown, mode: NetworkMode): FetchRequest {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    fail('params must be an object');
  }
  const raw = params as Record<string, unknown>;
  if (typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > MAX_ID_LENGTH) {
    fail('id must be a non-empty string');
  }
  if (typeof raw.url !== 'string' || raw.url.length === 0 || raw.url.length > MAX_URL_LENGTH) {
    fail(`url must be a string of at most ${MAX_URL_LENGTH} characters`);
  }
  let url: URL;
  try {
    url = new URL(raw.url);
  } catch {
    fail('url is not a valid absolute URL');
  }
  if (!schemeAllowed(mode, url.protocol)) {
    fail('only http: and https: URLs are allowed');
  }
  if (url.username !== '' || url.password !== '') {
    fail('credentials in the URL are not allowed; use an authorization header');
  }
  const method = raw.method === undefined ? 'GET' : typeof raw.method === 'string' ? raw.method.toUpperCase() : fail('method must be a string');
  if (!METHODS.has(method)) {
    fail('method must be one of GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
  }
  const headers = parseHeaders(raw.headers);
  let body: Buffer | undefined;
  if (raw.body !== undefined) {
    if (typeof raw.body !== 'string') {
      fail('body must be a string');
    }
    if (method === 'GET' || method === 'HEAD') {
      fail(`${method} requests cannot have a body`);
    }
    body = Buffer.from(raw.body, 'utf8');
    if (body.length > MAX_REQUEST_BODY_BYTES) {
      fail(`body is larger than ${MAX_REQUEST_BODY_BYTES} bytes`);
    }
  }
  return {
    id: raw.id,
    url,
    method,
    headers,
    body,
    timeoutMs: boundedInt(raw.timeoutMs, 'timeoutMs', MAX_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    maxBytes: boundedInt(raw.maxBytes, 'maxBytes', MAX_RESPONSE_BYTES, MAX_RESPONSE_BYTES),
  };
}
