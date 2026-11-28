// One job: pending host -> page requests: ids, timeouts, answers. Pure, timers injected.
import type { DebugAnswer } from './debugProtocol';

export interface RequestTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** A failed request: `code` is one of `timeout`, `page-reloaded`, `page-closed`, `page-unavailable`, or the page's own. */
export class DebugRequestError extends Error {
  constructor(
    readonly code: string,
    message: string = code,
    /** True when the page itself answered with this error (as opposed to the host's own timeout, reload, close). */
    readonly fromPage = false,
  ) {
    super(message);
    this.name = 'DebugRequestError';
  }
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

interface Pending {
  resolve(result: unknown): void;
  reject(error: DebugRequestError): void;
  timer: unknown;
}

export class DebugRequestTracker {
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;

  constructor(private readonly timers: RequestTimers) {}

  get size(): number {
    return this.pending.size;
  }

  /** Allocates an id; `send` posts the request. The promise settles on `resolve`, `rejectAll` or the timeout. */
  start(send: (id: number) => void, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS): Promise<unknown> {
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = this.timers.setTimeout(() => {
        this.pending.delete(id);
        reject(new DebugRequestError('timeout', `no answer from the page within ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        send(id);
      } catch (error) {
        this.fail(id, error instanceof DebugRequestError ? error : new DebugRequestError('page-unavailable', String(error)));
      }
    });
  }

  /** Settles request `id` with a page answer; an unknown or late id is ignored. */
  resolve(id: number, answer: DebugAnswer): boolean {
    const entry = this.pending.get(id);
    if (!entry) {
      return false;
    }
    this.pending.delete(id);
    this.timers.clearTimeout(entry.timer);
    if (answer.ok) {
      entry.resolve(answer.result);
    } else {
      entry.reject(new DebugRequestError(answer.error.code, answer.error.message, true));
    }
    return true;
  }

  /** Rejects one request (for example when posting failed). */
  fail(id: number, error: DebugRequestError): void {
    const entry = this.pending.get(id);
    if (entry) {
      this.pending.delete(id);
      this.timers.clearTimeout(entry.timer);
      entry.reject(error);
    }
  }

  rejectAll(code: string, message?: string): void {
    const all = [...this.pending.entries()];
    this.pending.clear();
    for (const [, entry] of all) {
      this.timers.clearTimeout(entry.timer);
      entry.reject(new DebugRequestError(code, message));
    }
  }
}

export const REAL_REQUEST_TIMERS: RequestTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};
