// One job: poll a condition at a fixed interval up to a total time, with injectable timers. Pure: no `vscode` import.
import type { Timers } from './waitFor';

export const POLL_INTERVAL_MS = 100;

/** Resolves true as soon as `condition()` is true, false when `totalMs` passed first. */
export async function pollUntil(condition: () => boolean, totalMs: number, timers: Timers, intervalMs = POLL_INTERVAL_MS): Promise<boolean> {
  let waited = 0;
  while (!condition()) {
    if (waited >= totalMs) {
      return false;
    }
    await new Promise<void>((resolve) => {
      timers.setTimeout(resolve, intervalMs);
    });
    waited += intervalMs;
  }
  return true;
}
