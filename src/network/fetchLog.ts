// What the "Persephone Boards" output channel says about a network request. Pure: no `vscode` import.
// Query strings often carry API keys, so the query is replaced by `?...`; header values are never logged (the
// session does not pass them here) and the body only as a byte count. URL credentials never get this far.
const MAX_PATH_LOG = 200;

/** `https://host:port/path?...`: scheme, host, port and path (cut at 200 characters), no query, no fragment. */
export function describeUrl(url: URL): string {
  const path = url.pathname.length > MAX_PATH_LOG ? `${url.pathname.slice(0, MAX_PATH_LOG)}...` : url.pathname;
  return `${url.protocol}//${url.host}${path}${url.search.length > 1 ? '?...' : ''}`;
}

export function describeStart(boardName: string, seq: number, method: string, url: URL, bodyBytes: number | undefined): string {
  const body = bodyBytes ? ` (${bodyBytes} bytes body)` : '';
  return `[${boardName}] network #${seq} ${method} ${describeUrl(url)}${body}`;
}

export interface ResultSummary {
  status?: number;
  durationMs: number;
  bytes?: number;
  redirected?: boolean;
  /** Failure text (a fixed class text), if any. */
  failure?: string;
  timedOut?: boolean;
  cancelled?: boolean;
  /** Reason class of a policy refusal. */
  refusal?: string;
}

export function describeResult(boardName: string, seq: number, summary: ResultSummary): string {
  const flags: string[] = [];
  if (summary.redirected) {
    flags.push('[redirected]');
  }
  if (summary.timedOut) {
    flags.push('[timed out]');
  }
  if (summary.cancelled) {
    flags.push('[cancelled]');
  }
  if (summary.refusal) {
    flags.push(`[refused: ${summary.refusal}]`);
  }
  const head =
    summary.status !== undefined
      ? `${summary.status} ${summary.durationMs}ms ${summary.bytes ?? 0} bytes`
      : `failed${summary.failure ? ` (${summary.failure})` : ''} ${summary.durationMs}ms`;
  return `[${boardName}] network #${seq} ${[head, ...flags].join(' ')}`;
}

export function describeRedirect(boardName: string, seq: number, host: string): string {
  return `[${boardName}] network #${seq} redirect to ${host}`;
}
