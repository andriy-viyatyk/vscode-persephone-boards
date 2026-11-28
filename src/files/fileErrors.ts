// Persephone's file error model on the bridge (doc/persephone-subset.md section 7): a coded failure carries a
// `boardCode` (the page shim throws an `Error` with that `.code`), a plain one carries none. No `vscode` import.
import { permissionDeniedMessage } from '../permissions/effectiveGrant';
import { BridgeFailure, type BridgeErrorCode } from '../bridge/protocol';

/** The closed bridge code behind a Persephone `.code` (only the debug buffer reads it). */
export function bridgeCodeFor(code: string): BridgeErrorCode {
  if (code === 'permission-denied') {
    return 'permission-denied';
  }
  if (code === 'not-found' || code === 'ENOENT') {
    return 'not-found';
  }
  if (code === 'invalid-argument') {
    return 'invalid-params';
  }
  if (code.startsWith('too-many-') || code === 'depth-limit') {
    return 'limit-exceeded';
  }
  return 'io-error';
}

/** A failure the board sees as an `Error` with `.code === code`. */
export function coded(code: string, message: string): BridgeFailure {
  return new BridgeFailure(bridgeCodeFor(code), message, code);
}

/** A failure the board sees as a plain `Error` (no `.code`). */
export function plain(message: string): BridgeFailure {
  return new BridgeFailure('io-error', message);
}

/** Persephone's denial error: a plain `Error` whose message starts with `permission-denied:`. */
export function deniedError(flag = 'fileSystem'): Error {
  return new Error(permissionDeniedMessage(flag));
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}

/** Port of `rpc/errors.ts:16-23`: a string `.code` passes through, a `permission-denied:` message is coded, the rest is `io-error`. */
export function fileAccessError(error: unknown): BridgeFailure {
  if (error instanceof BridgeFailure) {
    return error;
  }
  const existing = codeOf(error);
  if (typeof existing === 'string') {
    return coded(existing, errorMessage(error));
  }
  const message = errorMessage(error);
  return coded(message.startsWith('permission-denied:') ? 'permission-denied' : 'io-error', message);
}

/** Port of `asBoardRpcError` (`rpc/errors.ts:11-15`): a string `.code` makes it coded, anything else stays plain. */
export function asBoardError(error: unknown): BridgeFailure {
  if (error instanceof BridgeFailure) {
    return error;
  }
  const code = codeOf(error);
  return typeof code === 'string' ? coded(code, errorMessage(error)) : plain(errorMessage(error));
}

export function isDenied(error: unknown): boolean {
  return errorMessage(error).startsWith('permission-denied:') || (error instanceof BridgeFailure && error.boardCode === 'permission-denied');
}
