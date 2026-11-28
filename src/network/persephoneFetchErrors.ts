// What a board sees when `persephone.fetch` fails: Persephone's texts (a plain `Error`, no `.code`). Pure: no `vscode` import.
import { BridgeFailure } from '../bridge/protocol';
import { permissionDeniedMessage } from '../permissions/effectiveGrant';
import { FetchFailure } from './fetchErrors';

/**
 * Policy refusal (an address `"internet"` does not reach, a revoked or missing grant) -> the `"network"` denial text; our own
 * timeout -> `Request timeout [<ms>ms]: <url>`; a limit -> its named text; a network error -> the raw Node message; anything
 * else keeps the message it has. Always a `BridgeFailure` without `boardCode`, so the page raises a plain `Error`.
 */
export function toPersephoneFetchFailure(error: unknown, context: { url: string; timeoutMs: number }): BridgeFailure {
  if (error instanceof FetchFailure) {
    if (error.refusal !== undefined || error.code === 'permission-denied') {
      return new BridgeFailure('permission-denied', permissionDeniedMessage('network'));
    }
    if (error.failureClass === 'timed out' && error.detail === undefined) {
      return new BridgeFailure('io-error', `Request timeout [${context.timeoutMs}ms]: ${context.url}`);
    }
    return new BridgeFailure(error.code, error.detail ?? error.message);
  }
  if (error instanceof BridgeFailure) {
    return error.code === 'permission-denied'
      ? new BridgeFailure('permission-denied', permissionDeniedMessage('network'))
      : new BridgeFailure(error.code, error.message);
  }
  return new BridgeFailure('internal', 'Network request failed.');
}
