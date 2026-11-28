// One `network.fetch`: the redirect loop. Every hop is re-parsed, re-checked (literal host and checked `lookup`)
// and re-policed; one timeout spans all hops. No `vscode` import.
import { checkLiteral, createCheckedLookup, type LookupFunction } from './checkedLookup';
import {
  FetchFailure,
  classifyNetworkError,
  refusalFailure,
  NetworkRefusal,
  type NetworkMode,
} from './fetchErrors';
import type { FetchRequest } from './fetchRequest';
import { performRequest } from './httpClient';
import { MAX_REDIRECTS } from './networkLimits';
import { checkRedirect, isRedirectStatus, type HopRequest } from './networkPolicy';

export interface FetchResult {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  url: string;
  redirected: boolean;
  body: string;
  /** The body undecoded (what the page of `window.persephone.fetch` gets). */
  raw: Buffer;
  /** Size of the body in bytes (for the log). */
  bytes: number;
  /** Redirects followed. */
  hops: number;
}

export interface RunnerDeps {
  mode: NetworkMode;
  userAgent: string;
  /** Default: the checked system lookup for `mode`. A test seam. */
  lookup?: LookupFunction;
  /** External cancellation (cancel, reload, dispose). */
  signal?: AbortSignal;
  /** Called with the host of every redirect hop (for the log). */
  onRedirect?(host: string): void;
  /** `window.persephone.fetch`: no text decode (`body` stays empty) and a 3xx without `Location` is an error, as in Persephone. */
  binary?: boolean;
}

class AbortReason {
  constructor(readonly kind: 'timeout' | 'cancelled') {}
}

function toFailure(error: unknown, signal: AbortSignal): FetchFailure | Error {
  // An abort wins: it destroys the sockets, whose errors are only its consequence.
  if (signal.aborted) {
    return signal.reason instanceof AbortReason && signal.reason.kind === 'timeout'
      ? new FetchFailure('io-error', 'timed out', 'timed out')
      : new FetchFailure('io-error', 'cancelled', 'cancelled');
  }
  if (error instanceof FetchFailure) {
    return error;
  }
  if (error instanceof NetworkRefusal) {
    return refusalFailure(error.reason);
  }
  return classifyNetworkError(error);
}

const decoder = new TextDecoder('utf-8');

export async function runFetch(request: FetchRequest, deps: RunnerDeps): Promise<FetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new AbortReason('timeout')), request.timeoutMs);
  const onExternalAbort = (): void => controller.abort(new AbortReason('cancelled'));
  if (deps.signal?.aborted) {
    onExternalAbort();
  } else {
    deps.signal?.addEventListener('abort', onExternalAbort, { once: true });
  }
  const lookup = deps.lookup ?? createCheckedLookup(deps.mode);
  try {
    let url = request.url;
    let current: HopRequest = { method: request.method, headers: request.headers, body: request.body };
    let hops = 0;
    for (;;) {
      if (controller.signal.aborted) {
        throw toFailure(undefined, controller.signal);
      }
      checkLiteral(deps.mode, url.hostname);
      const result = await performRequest(
        { url, ...current },
        { lookup, signal: controller.signal, maxBytes: request.maxBytes, userAgent: deps.userAgent },
      );
      if (deps.binary && isRedirectStatus(result.status) && !result.location) {
        const text = `Redirect ${result.status} without Location header`;
        throw new FetchFailure('io-error', text, 'other', undefined, text);
      }
      if (isRedirectStatus(result.status) && result.location) {
        if (hops >= (request.maxRedirects ?? MAX_REDIRECTS)) {
          throw new FetchFailure('io-error', 'too many redirects', 'too many redirects', undefined, 'Too many redirects');
        }
        let next: URL;
        try {
          next = new URL(result.location, url);
        } catch {
          throw new FetchFailure('io-error', 'invalid redirect location');
        }
        if (next.username !== '' || next.password !== '') {
          throw new FetchFailure('io-error', 'redirect with credentials in the URL');
        }
        current = checkRedirect(deps.mode, url, next, current, result.status);
        url = next;
        hops += 1;
        deps.onRedirect?.(url.host);
        continue;
      }
      return {
        status: result.status,
        statusText: result.statusText,
        headers: result.headers,
        url: url.href,
        redirected: hops > 0,
        body: deps.binary ? '' : decoder.decode(result.bytes),
        raw: result.bytes,
        bytes: result.bytes.length,
        hops,
      };
    }
  } catch (error) {
    throw toFailure(error, controller.signal);
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }
}
