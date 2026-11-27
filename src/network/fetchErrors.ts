// Failure types of `network.fetch`. Pure: no `vscode` import.
import { BridgeFailure } from '../bridge/protocol';

export type NetworkMode = 'internet' | 'full';

/** The policy refused an address before any connection was made. The reason class is for logs only, never for the board. */
export class NetworkRefusal extends Error {
  constructor(readonly reason: string) {
    super(`refused address (${reason})`);
    this.name = 'NetworkRefusal';
  }
}

/** Short fixed texts a board sees for `io-error`. */
export type FailureClass =
  | 'timed out'
  | 'connection refused'
  | 'connection reset'
  | 'connection failed'
  | 'name not found'
  | 'certificate error'
  | 'too many redirects'
  | 'cancelled'
  | 'other';

export const REFUSAL_MESSAGE = '"internet" access does not reach this address (loopback, private or link-local)';

export class FetchFailure extends BridgeFailure {
  constructor(
    code: ConstructorParameters<typeof BridgeFailure>[0],
    message: string,
    readonly failureClass: FailureClass = 'other',
    /** Set for a policy refusal: the reason class, logged only. */
    readonly refusal?: string,
  ) {
    super(code, message);
  }
}

export function refusalFailure(reason: string): FetchFailure {
  return new FetchFailure('permission-denied', REFUSAL_MESSAGE, 'other', reason);
}

const CERT_CODES = /^(CERT_|DEPTH_ZERO|UNABLE_TO_|SELF_SIGNED|ERR_TLS_CERT|ERR_SSL_|HOSTNAME_MISMATCH|EPROTO)/;

function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Maps a Node network error to a failure with a fixed class text. The raw error is for the log. */
export function classifyNetworkError(error: unknown): FetchFailure {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (current instanceof NetworkRefusal) {
      return refusalFailure(current.reason);
    }
    current = (current as { cause?: unknown }).cause;
  }
  const inner = (error as { errors?: unknown[] } | null | undefined)?.errors?.[0];
  const code = codeOf(error) ?? codeOf(inner) ?? '';
  const io = (text: FailureClass): FetchFailure => new FetchFailure('io-error', text, text);
  if (code === 'ECONNREFUSED') {
    return io('connection refused');
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EAI_NODATA') {
    return io('name not found');
  }
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') {
    return io('timed out');
  }
  if (code === 'ECONNRESET' || code === 'EPIPE') {
    return io('connection reset');
  }
  if (CERT_CODES.test(code)) {
    return io('certificate error');
  }
  return io('connection failed');
}
