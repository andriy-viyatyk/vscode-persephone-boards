// Persephone's error model for the page shim (doc/persephone-subset.md sections 0 and 7): a failure is either coded
// (an `Error` with an own string `.code`) or plain (no `.code`). Only a host failure that carries a `boardCode` is coded;
// every other failure, whatever its bridge code, a timeout included, is a plain `Error`. DOM-free.
import { BridgeFailure } from '../../bridge/protocol';
import { BoardBridgeError, HOST_TIMEOUT_MESSAGE } from '../bridgeClient';

/** `persephone.var.*` may wait on a keychain prompt: longer than the default 30 seconds. */
export const VAR_TIMEOUT_MS = 60_000;
/** Persephone's own text for a request that cannot reach the host (`board-host-frame-channel.ts:80-82`). */
export const HOST_UNAVAILABLE_MESSAGE = 'Persephone host is unavailable.';

export function plainError(message: string): Error {
  return new Error(message);
}

export function codedError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

/** Maps whatever a request or a validator threw to the error a board sees. */
export function toBoardError(failure: unknown): Error {
  if (failure instanceof BoardBridgeError) {
    if (typeof failure.boardCode === 'string' && failure.boardCode !== 'error') {
      return codedError(failure.boardCode, failure.message);
    }
    if (failure.code === 'internal' && failure.message === HOST_TIMEOUT_MESSAGE) {
      return plainError(HOST_UNAVAILABLE_MESSAGE);
    }
    return plainError(failure.message);
  }
  if (failure instanceof BridgeFailure) {
    // A page-side validator (the same functions the host runs): Persephone's text, class and code lost on the wire.
    return plainError(failure.message);
  }
  return failure instanceof Error ? failure : plainError(String(failure));
}
