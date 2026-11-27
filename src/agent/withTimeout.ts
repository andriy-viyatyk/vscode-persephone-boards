// One job: race an awaited VS Code call against a timeout without cancelling it. A command that raises a
// dialog does not resolve until the user acts and cannot be cancelled, so nodes report `pending` instead of
// hanging. Pure: no `vscode` import.

/** Timeout of awaited UI commands (open, diff, split, focus, layout, closing tabs). */
export const UI_TIMEOUT_MS = 10_000;

export async function raceTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<{ done: true; value: T } | { done: false }> {
  const settled = work.then((value) => ({ done: true as const, value }));
  settled.catch(() => undefined); // a failure after the timeout must not become an unhandled rejection
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ done: false }>((resolve) => {
    timer = setTimeout(() => resolve({ done: false }), timeoutMs);
  });
  try {
    return await Promise.race([settled, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function pendingNote(timeoutMs: number): string {
  return `still running after ${Math.round(timeoutMs / 1000)} s; it may be waiting for the user (a dialog or quick pick). It was not cancelled.`;
}
