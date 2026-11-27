// Validation of untrusted state keys and values. Pure: no `vscode` import.
import { BridgeFailure, type JsonValue } from './protocol';

export const MAX_STATE_KEY_LENGTH = 256;
export const MAX_STATE_DEPTH = 32;
export const MAX_STATE_BYTES = 1024 * 1024;

export function validateStateKey(key: unknown): string {
  if (typeof key !== 'string' || key.length === 0) {
    throw new BridgeFailure('invalid-params', 'key must be a non-empty string');
  }
  if (key.length > MAX_STATE_KEY_LENGTH) {
    throw new BridgeFailure('limit-exceeded', `key is longer than ${MAX_STATE_KEY_LENGTH} characters`);
  }
  if (key === '__proto__') {
    throw new BridgeFailure('invalid-params', 'key "__proto__" is not allowed');
  }
  return key;
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/** JSON-only (no undefined, functions, symbols, bigint, NaN/Infinity, class instances, cycles), depth <= 32. */
export function validateStateValue(value: unknown): JsonValue {
  const ancestors = new Set<object>();
  const walk = (node: unknown, depth: number): void => {
    if (node === null || typeof node === 'string' || typeof node === 'boolean') {
      return;
    }
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) {
        throw new BridgeFailure('invalid-params', 'value contains a non-finite number');
      }
      return;
    }
    if (typeof node !== 'object') {
      throw new BridgeFailure('invalid-params', `value is not JSON (${typeof node})`);
    }
    if (depth > MAX_STATE_DEPTH) {
      throw new BridgeFailure('limit-exceeded', `value is nested deeper than ${MAX_STATE_DEPTH} levels`);
    }
    if (ancestors.has(node)) {
      throw new BridgeFailure('invalid-params', 'value contains a cycle');
    }
    const isArray = Array.isArray(node);
    if (!isArray && !isPlainObject(node)) {
      throw new BridgeFailure('invalid-params', 'value contains a non-plain object');
    }
    ancestors.add(node);
    for (const child of isArray ? node : Object.values(node)) {
      walk(child, depth + 1);
    }
    ancestors.delete(node);
  };
  walk(value, 1);
  return value as JsonValue;
}

/** Serialized size in bytes (UTF-8). */
export function serializedSize(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

export function assertWithinStoreLimit(record: unknown): void {
  if (serializedSize(record) > MAX_STATE_BYTES) {
    throw new BridgeFailure('limit-exceeded', `board state would exceed ${MAX_STATE_BYTES} bytes`);
  }
}
