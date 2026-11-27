// One job: wait for a promise at most `ms` without cancelling it, with injectable timers so timeouts are
// unit-tested without waiting. Pure: no `vscode` import.

export interface Timers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const REAL_TIMERS: Timers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type WaitResult<T> = { value: T; timedOut?: undefined } | { timedOut: true };

export async function waitWithTimeout<T>(promise: Promise<T>, ms: number, timers: Timers = REAL_TIMERS): Promise<WaitResult<T>> {
  const settled = promise.then((value) => ({ value }));
  settled.catch(() => undefined); // a failure after the timeout must not become an unhandled rejection
  let handle: unknown;
  const timeout = new Promise<{ timedOut: true }>((resolve) => {
    handle = timers.setTimeout(() => resolve({ timedOut: true }), ms);
  });
  try {
    return await Promise.race([settled, timeout]);
  } finally {
    timers.clearTimeout(handle);
  }
}
