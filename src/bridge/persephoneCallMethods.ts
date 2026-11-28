// Host half of `persephone.call(path, options?)` (US-054). One job: validate the untrusted request, gate it on the live
// `appScripting` grant with Persephone's texts, hand it to the `BoardCallPort` and map every failure to a `BridgeFailure`
// that carries the text (anything else would be answered `internal error`). The tree, the path filter and every VS Code call
// live behind the port, in the extension host; this module holds no tree. Over a port, no `vscode` import.
// No `requires`: the denial text must be Persephone's exact text, as in `persephoneOpenMethods`.
import { permissionDeniedMessage } from '../permissions/effectiveGrant';
import type { BoardCallPort, BoardCallRequest } from '../agent/boardCall';
import type { BridgeMethod } from './bridgeMethods';
import { BridgeFailure, PERSEPHONE_METHODS } from './protocol';

export const MAX_CALL_PATH_LENGTH = 4096;
export const MAX_CALL_ARGS_BYTES = 256 * 1024;

export const CALL_NOT_PERMITTED_MESSAGE = 'This Board is not permitted to use persephone.call().';
export const CALL_HOST_UNAVAILABLE_MESSAGE = 'Persephone host is unavailable.';
/** The resolver's own text for both given (`ai-vision` `resolveCall`). */
export const CALL_ARGS_AND_VALUE_MESSAGE = '"args" and "value" are mutually exclusive: call a method, or assign a property, not both.';

const invalid = (message: string): BridgeFailure => new BridgeFailure('invalid-params', message);

function jsonBytes(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? 0 : Buffer.byteLength(json, 'utf8');
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** Every field is checked; unknown fields are dropped (the request is rebuilt, never passed on as received). */
export function parseBoardCallRequest(params: unknown): BoardCallRequest {
  const wrapper = params && typeof params === 'object' && !Array.isArray(params) ? (params as Record<string, unknown>).request : undefined;
  if (!wrapper || typeof wrapper !== 'object' || Array.isArray(wrapper)) {
    throw invalid('Invalid board call request.');
  }
  const raw = wrapper as Record<string, unknown>;
  if (typeof raw.path !== 'string' || raw.path === '') {
    throw invalid('persephone.call() needs a non-empty path.');
  }
  if (raw.path.length > MAX_CALL_PATH_LENGTH) {
    throw invalid(`persephone.call() path cannot exceed ${MAX_CALL_PATH_LENGTH} characters.`);
  }
  const request: BoardCallRequest = { path: raw.path };
  if (raw.args !== undefined) {
    if (!Array.isArray(raw.args)) {
      throw invalid('persephone.call() options.args must be an array.');
    }
    if (jsonBytes(raw.args) > MAX_CALL_ARGS_BYTES) {
      throw invalid(`persephone.call() options.args cannot exceed ${MAX_CALL_ARGS_BYTES} bytes.`);
    }
    request.args = raw.args;
  }
  if (raw.value !== undefined) {
    if (request.args !== undefined) {
      throw invalid(CALL_ARGS_AND_VALUE_MESSAGE);
    }
    if (jsonBytes(raw.value) > MAX_CALL_ARGS_BYTES) {
      throw invalid(`persephone.call() options.value cannot exceed ${MAX_CALL_ARGS_BYTES} bytes.`);
    }
    request.value = raw.value;
  }
  if (raw.maxLength !== undefined) {
    if (typeof raw.maxLength !== 'number' || !Number.isSafeInteger(raw.maxLength) || raw.maxLength < 1) {
      throw invalid('persephone.call() options.maxLength must be a positive integer.');
    }
    request.maxLength = raw.maxLength;
  }
  if (raw.timeoutMs !== undefined) {
    if (typeof raw.timeoutMs !== 'number' || !Number.isSafeInteger(raw.timeoutMs) || raw.timeoutMs < 1) {
      throw invalid('Board call timeoutMs must be a positive integer.');
    }
    request.timeoutMs = raw.timeoutMs;
  }
  return request;
}

/** `port` is read per call: the agent tree is built after the panels' bridges, so it arrives late (`undefined` until then, and in tests). */
export function createPersephoneCallMethods(getPort: () => BoardCallPort | undefined): BridgeMethod[] {
  return [
    {
      name: PERSEPHONE_METHODS.call,
      handler: async ({ entry, params, grant }) => {
        // Evaluated per call from the live grant: a Reset, a deny or a revoked trust applies to the next call of an open board.
        if (!grant.request.appScripting) {
          throw new BridgeFailure('permission-denied', permissionDeniedMessage('appScripting'));
        }
        if (!grant.effective.appScripting) {
          throw new BridgeFailure('permission-denied', CALL_NOT_PERMITTED_MESSAGE);
        }
        const request = parseBoardCallRequest(params);
        const port = getPort();
        if (!port) {
          throw new BridgeFailure('internal', CALL_HOST_UNAVAILABLE_MESSAGE);
        }
        try {
          // The port answers a JSON value (never `undefined`: that is rejected as non-serializable), so the wire `result` is always present.
          return await port.call(entry.id, request);
        } catch (error) {
          throw new BridgeFailure('internal', error instanceof Error ? error.message : String(error));
        }
      },
    },
  ];
}
