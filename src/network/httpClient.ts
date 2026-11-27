// One HTTP hop: `http` / `https.request` with the checked `lookup`, no agent (one connection per request), a
// streamed read under the size cap and content decoding. No `vscode` import.
import * as http from 'node:http';
import * as https from 'node:https';
import * as zlib from 'node:zlib';
import type { Readable } from 'node:stream';
import { FetchFailure, classifyNetworkError } from './fetchErrors';
import type { LookupFunction } from './checkedLookup';
import type { HopRequest } from './networkPolicy';

export interface HopSpec extends HopRequest {
  url: URL;
}

export interface HopDeps {
  lookup: LookupFunction;
  signal: AbortSignal;
  maxBytes: number;
  userAgent: string;
}

export interface HopResult {
  status: number;
  statusText: string;
  /** Lower-cased names, duplicates joined by `, `, no `set-cookie`. */
  headers: Record<string, string>;
  location: string | undefined;
  /** Decoded body; empty for a redirect (the body of a redirect is never read). */
  bytes: Buffer;
}

function collectHeaders(rawHeaders: readonly string[]): Record<string, string> {
  const headers: Record<string, string> = {};
  for (let index = 0; index + 1 < rawHeaders.length; index += 2) {
    const name = rawHeaders[index].toLowerCase();
    if (name === 'set-cookie') {
      continue;
    }
    headers[name] = name in headers ? `${headers[name]}, ${rawHeaders[index + 1]}` : rawHeaders[index + 1];
  }
  return headers;
}

function decoderFor(encoding: string): (() => zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress) | 'identity' | undefined {
  switch (encoding) {
    case '':
    case 'identity':
      return 'identity';
    case 'gzip':
    case 'x-gzip':
      return () => zlib.createGunzip();
    case 'deflate':
      return () => zlib.createInflate();
    case 'br':
      return () => zlib.createBrotliDecompress();
    default:
      return undefined;
  }
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

export function performRequest(spec: HopSpec, deps: HopDeps): Promise<HopResult> {
  return new Promise<HopResult>((resolve, reject) => {
    const lib = spec.url.protocol === 'https:' ? https : http;
    const headers: Record<string, string> = { 'user-agent': deps.userAgent, ...spec.headers, 'accept-encoding': 'identity' };
    if (spec.body) {
      headers['content-length'] = String(spec.body.length);
    }
    let settled = false;
    let request: http.ClientRequest | undefined;
    const finish = (error: unknown, result?: HopResult, streams: Readable[] = []): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (error) {
        for (const stream of streams) {
          stream.destroy();
        }
        request?.destroy();
        reject(error);
      } else {
        resolve(result as HopResult);
      }
    };
    try {
      request = lib.request(spec.url, {
        method: spec.method,
        headers,
        agent: false,
        lookup: deps.lookup as http.RequestOptions['lookup'],
        signal: deps.signal,
      });
    } catch (error) {
      finish(classifyNetworkError(error));
      return;
    }
    request.on('error', (error) => finish(classifyNetworkError(error)));
    request.on('response', (response) => {
      const status = response.statusCode ?? 0;
      const responseHeaders = collectHeaders(response.rawHeaders);
      const base = { status, statusText: response.statusMessage ?? '', headers: responseHeaders, location: responseHeaders.location };
      if (isRedirect(status) && base.location) {
        response.resume();
        response.destroy();
        finish(undefined, { ...base, bytes: Buffer.alloc(0) });
        return;
      }
      const decode = decoderFor((responseHeaders['content-encoding'] ?? '').trim().toLowerCase());
      if (!decode) {
        finish(new FetchFailure('io-error', 'unsupported content-encoding'), undefined, [response]);
        return;
      }
      const tooBig = (): FetchFailure => new FetchFailure('limit-exceeded', `response is larger than ${deps.maxBytes} bytes`);
      const declared = Number(responseHeaders['content-length']);
      if (decode === 'identity' && Number.isFinite(declared) && declared > deps.maxBytes) {
        finish(tooBig(), undefined, [response]);
        return;
      }
      const streams: Readable[] = [response];
      let source: Readable = response;
      if (decode !== 'identity') {
        const decoder = decode();
        streams.push(decoder);
        decoder.on('error', () => finish(new FetchFailure('io-error', 'invalid response encoding'), undefined, streams));
        response.pipe(decoder);
        source = decoder;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      source.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > deps.maxBytes) {
          finish(tooBig(), undefined, streams);
          return;
        }
        chunks.push(chunk);
      });
      source.on('end', () => finish(undefined, { ...base, bytes: Buffer.concat(chunks) }));
      response.on('error', (error) => finish(classifyNetworkError(error), undefined, streams));
      response.on('close', () => {
        if (!response.complete) {
          finish(new FetchFailure('io-error', 'connection reset', 'connection reset'), undefined, streams);
        }
      });
    });
    request.end(spec.body);
  });
}
