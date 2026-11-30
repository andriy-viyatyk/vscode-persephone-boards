// One job: `persephone.call(path, options?)` for a board (US-054). Resolves one request against the whole agent tree (as in
// Persephone; only protected settings writes are refused) and returns the bounded plain value, the way Persephone's `call` does, not the text
// blocks an agent gets. The extension host runs it; the webview only forwards a validated request. No `vscode` import.
import type { IAiVisible } from './aiVisionLoader';
import { blockedPathMessage, checkBoardPath } from './boardCallFilter';
import { resolveCallRequest } from './callResolve';
import { toJsonSafe } from './jsonSafe';
import { MAX_IMAGE_BYTES, splitImage } from './resultImage';
import { SeenKindsSession } from './seenKindsSession';
import { raceTimeout } from './withTimeout';

/** Default and largest `maxLength` of a board call (Persephone has no bound; this host does). */
export const BOARD_CALL_MAX_LENGTH = 1_000_000;
/** The largest serialized result of a board call. */
export const BOARD_CALL_MAX_BYTES = 1024 * 1024;
/** The largest serialized image result (a screenshot record): the agent's image cap in base64, plus its metadata. */
export const BOARD_CALL_MAX_IMAGE_BYTES = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 64 * 1024;
/** The host deadline when the call names none (Persephone's `boards.callTimeoutMs` default). */
export const BOARD_CALL_DEFAULT_TIMEOUT_MS = 30_000;
/** Calls in flight per board. */
export const BOARD_CALL_MAX_IN_FLIGHT = 8;

export const BOARD_CALL_TIMEOUT_MESSAGE = 'Request timed out.';
export const BOARD_CALL_TOO_MANY_MESSAGE = 'Too many persephone.call() requests in flight.';
export const BOARD_CALL_PENDING_MESSAGE = 'persephone.call() is still waiting for a dialog; it was not cancelled.';
export const BOARD_CALL_NOT_SERIALIZABLE_MESSAGE = 'Board call returned a non-serializable value.';
export const BOARD_CALL_TOO_LARGE_MESSAGE = 'Board call result is too large; narrow the path or lower maxLength.';

/** A validated board call: the options of Persephone's `persephone.call`. */
export interface BoardCallRequest {
  path: string;
  args?: unknown[];
  value?: unknown;
  maxLength?: number;
  timeoutMs?: number;
}

export interface BoardCallPort {
  /** Rejects with a plain `Error` carrying the text the board sees. `boardId` keys the in-flight cap. */
  call(boardId: string, request: BoardCallRequest): Promise<unknown>;
}

export interface BoardCallPortDeps {
  /** The agent root: a board resolves against the whole tree, as in Persephone. */
  root: IAiVisible;
  isTrusted: () => boolean;
  defaultTimeoutMs?: number;
  maxInFlight?: number;
  maxBytes?: number;
}

/** The resolver never sets `ICallResult.pending`; the nodes answer a dialog they stopped waiting for as `{ pending: true, note }` in the result. */
function hasPendingFlag(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && (value as { pending?: unknown }).pending === true;
}

export function createBoardCallPort(deps: BoardCallPortDeps): BoardCallPort {
  const root = deps.root;
  const session = new SeenKindsSession();
  const defaultTimeoutMs = deps.defaultTimeoutMs ?? BOARD_CALL_DEFAULT_TIMEOUT_MS;
  const maxInFlight = deps.maxInFlight ?? BOARD_CALL_MAX_IN_FLIGHT;
  const maxBytes = deps.maxBytes ?? BOARD_CALL_MAX_BYTES;
  const inFlight = new Map<string, number>();

  async function run(request: BoardCallRequest): Promise<unknown> {
    const blocked = await checkBoardPath(request);
    if (blocked !== undefined) {
      throw new Error(blockedPathMessage(blocked));
    }
    const raw: Record<string, unknown> = { path: request.path };
    if (request.args !== undefined) {
      raw.args = request.args;
    }
    if (request.value !== undefined) {
      raw.value = request.value;
    }
    if (request.maxLength !== undefined) {
      raw.maxLength = request.maxLength;
    }
    const resolved = await resolveCallRequest({ root, isTrusted: deps.isTrusted, session }, raw, {
      hints: 'never',
      maxLength: { max: BOARD_CALL_MAX_LENGTH, fallback: BOARD_CALL_MAX_LENGTH },
    });
    if ('failure' in resolved) {
      throw new Error(resolved.failure);
    }
    const { result } = resolved;
    // The resolver's text only: code, resolvedUpTo, hints, warnings, events and attention are an agent's, not a board's.
    if (result.error !== undefined) {
      throw new Error(result.error);
    }
    if (result.pending === true || hasPendingFlag(result.result)) {
      throw new Error(BOARD_CALL_PENDING_MESSAGE);
    }
    // An image (a screenshot record: type "image", base64 data, mimeType) comes back as the plain value, as in Persephone;
    // its base64 must not be cut, so it gets the image cap instead of the string and byte bounds.
    const image = splitImage(result) !== undefined;
    const safe = toJsonSafe(result.result, { depth: 32, items: 100_000, stringChars: image ? BOARD_CALL_MAX_IMAGE_BYTES : BOARD_CALL_MAX_LENGTH });
    const json = JSON.stringify(safe);
    if (json === undefined) {
      throw new Error(BOARD_CALL_NOT_SERIALIZABLE_MESSAGE);
    }
    if (Buffer.byteLength(json, 'utf8') > (image ? Math.max(maxBytes, BOARD_CALL_MAX_IMAGE_BYTES) : maxBytes)) {
      throw new Error(BOARD_CALL_TOO_LARGE_MESSAGE);
    }
    return JSON.parse(json) as unknown;
  }

  return {
    async call(boardId: string, request: BoardCallRequest): Promise<unknown> {
      const count = inFlight.get(boardId) ?? 0;
      if (count >= maxInFlight) {
        throw new Error(BOARD_CALL_TOO_MANY_MESSAGE);
      }
      inFlight.set(boardId, count + 1);
      // The slot is held until the work really settles, not until the board's deadline: a hung command keeps its slot.
      const work = run(request).finally(() => {
        const left = (inFlight.get(boardId) ?? 1) - 1;
        if (left <= 0) {
          inFlight.delete(boardId);
        } else {
          inFlight.set(boardId, left);
        }
      });
      // The work is not cancelled on a timeout: a command that opened a dialog cannot be.
      const outcome = await raceTimeout(work, request.timeoutMs ?? defaultTimeoutMs);
      if (!outcome.done) {
        throw new Error(BOARD_CALL_TIMEOUT_MESSAGE);
      }
      return outcome.value;
    },
  };
}
