// Validation of untrusted state keys and values, with Persephone's messages (`main/board-storage.ts:64-107,164-168`).
// Pure: no `vscode` import. The webview bundle runs the same functions before any request, so a page sees the
// same text the host would raise (the host validates again: the webview is untrusted).
//
// The codes stay `invalid-params` / `limit-exceeded` on the wire; the `persephone` shim turns every failure into a
// plain `Error` that carries only the message.
import { BridgeFailure, type JsonValue } from './protocol';

export const MAX_STATE_KEY_LENGTH = 256;
export const MAX_STATE_DEPTH = 32;
export const MAX_STATE_BYTES = 1024 * 1024;

export function validateStateKey(key: unknown): string {
  if (typeof key !== 'string') {
    throw new BridgeFailure('invalid-params', 'Board storage keys must be strings.');
  }
  if (key.length > MAX_STATE_KEY_LENGTH) {
    throw new BridgeFailure('limit-exceeded', `Board storage keys cannot exceed ${MAX_STATE_KEY_LENGTH} characters.`);
  }
  // Stricter than Persephone on purpose (a prototype-pollution guard); still a plain error for the page.
  if (key === '__proto__') {
    throw new BridgeFailure('invalid-params', 'Board storage key "__proto__" is not allowed.');
  }
  return key;
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function invalidValue(reason: string, code: 'invalid-params' | 'limit-exceeded' = 'invalid-params'): never {
  throw new BridgeFailure(code, `Invalid board storage value: ${reason}.`);
}

/** JSON-only (no undefined, functions, symbols, bigint, NaN/Infinity, class instances, cycles), nesting <= 32 levels. */
export function validateStateValue(value: unknown): JsonValue {
  const ancestors = new Set<object>();
  const walk = (node: unknown, depth: number): void => {
    if (node === null || typeof node === 'string' || typeof node === 'boolean') {
      return;
    }
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) {
        invalidValue('numbers must be finite');
      }
      return;
    }
    if (typeof node !== 'object') {
      invalidValue('only JSON values are supported');
    }
    const isArray = Array.isArray(node);
    if (!isArray && !isPlainObject(node)) {
      invalidValue('objects must be plain objects');
    }
    if (depth >= MAX_STATE_DEPTH) {
      invalidValue(`nesting cannot exceed ${MAX_STATE_DEPTH} levels`, 'limit-exceeded');
    }
    if (ancestors.has(node)) {
      invalidValue('cyclic values are not supported');
    }
    ancestors.add(node);
    if (isArray) {
      for (const child of node) {
        walk(child, depth + 1);
      }
    } else {
      for (const [key, child] of Object.entries(node)) {
        if (key.length > MAX_STATE_KEY_LENGTH) {
          invalidValue(`object keys cannot exceed ${MAX_STATE_KEY_LENGTH} characters`, 'limit-exceeded');
        }
        walk(child, depth + 1);
      }
    }
    ancestors.delete(node);
  };
  walk(value, 0);
  return value as JsonValue;
}

/** UTF-8 size of the store as Persephone measures it: `JSON.stringify(record, null, 2)`. */
export function serializedSize(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value, null, 2)).length;
}

export function assertWithinStoreLimit(record: unknown): void {
  if (serializedSize(record) > MAX_STATE_BYTES) {
    throw new BridgeFailure('limit-exceeded', `Board storage exceeds the ${MAX_STATE_BYTES}-byte limit.`);
  }
}
