// One job: validate JSON arguments of agent-node methods. Errors name the argument and give an
// example call (ai-vision error style). Pure: no `vscode` import.
import { suggestSimilar } from './textSearch';

export const MAX_SEARCH_LIMIT = 100;

function describe(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value;
}

export function requireString(value: unknown, name: string, example: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`"${name}" must be a non-empty string, got ${describe(value)}. Example: ${example}`);
  }
  return value;
}

export function optionalString(value: unknown, name: string, example: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return requireString(value, name, example);
}

export function optionalEnum<T extends string>(value: unknown, name: string, allowed: readonly T[], example: string): T | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new Error(`"${name}" must be one of ${allowed.map((item) => `"${item}"`).join(', ')}, got ${JSON.stringify(value)}. Example: ${example}`);
  }
  return value as T;
}

/** A positive integer, `fallback` when absent, clamped to `max`. */
export function optionalLimit(value: unknown, fallback: number, example: string, max = MAX_SEARCH_LIMIT): number {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(`"limit" must be a positive integer, got ${JSON.stringify(value)}. Example: ${example}`);
  }
  return Math.min(value, max);
}

/** An integer within [min, max]; `undefined` when absent. */
export function optionalInteger(value: unknown, name: string, example: string, range: { min?: number; max?: number } = {}): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = range;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    const bounds = range.min !== undefined || range.max !== undefined ? ` between ${range.min ?? 'any'} and ${range.max ?? 'any'}` : '';
    throw new Error(`"${name}" must be an integer${bounds}, got ${JSON.stringify(value)}. Example: ${example}`);
  }
  return value;
}

export function optionalBoolean(value: unknown, name: string, example: string): boolean | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'boolean') {
    throw new Error(`"${name}" must be true or false, got ${JSON.stringify(value)}. Example: ${example}`);
  }
  return value;
}

/** Throws when `options` has a key outside `allowed` (a typo must not be silently ignored). */
export function requireOptions(options: Record<string, unknown>, allowed: readonly string[], example: string): void {
  const unknown = Object.keys(options).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    const hints = unknown.flatMap((key) => {
      const near = suggestSimilar(allowed, key, 1);
      return near.length > 0 ? [`Did you mean ${near[0]}?`] : [];
    });
    throw new Error(
      `Unknown option${unknown.length > 1 ? 's' : ''} ${unknown.map((key) => `"${key}"`).join(', ')}. ${hints.length > 0 ? `${hints.join(' ')} ` : ''}Valid options: ${allowed.join(', ')}. Example: ${example}`,
    );
  }
}

/** A plain object (an options bag); `{}` when absent. */
export function optionalOptions(value: unknown, name: string, example: string): Record<string, unknown> {
  if (value === undefined || value === null) {
    return {};
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`"${name}" must be an object, got ${describe(value)}. Example: ${example}`);
  }
  return value as Record<string, unknown>;
}
