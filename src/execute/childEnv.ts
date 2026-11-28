// The environment a board's process gets. Pure: no `vscode` import. The platform is a parameter so the Windows
// rules (case-insensitive names) are testable anywhere.
import { BridgeFailure } from '../bridge/protocol';
import { MAX_ENV_ENTRIES, MAX_ENV_VALUE_LENGTH } from './executeLimits';

export type EnvMap = Record<string, string | undefined>;

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const INTERNAL_PREFIXES = ['VSCODE_', 'ELECTRON_'];
/** Names a board may not set: the host-internal families and the Node runtime flags we own. A foot-gun guard, not a boundary. */
const BLOCKED_OVERRIDES = [...INTERNAL_PREFIXES, 'NODE_OPTIONS'];

function startsWithAny(name: string, prefixes: readonly string[], caseInsensitive: boolean): boolean {
  const subject = caseInsensitive ? name.toUpperCase() : name;
  return prefixes.some((prefix) => subject.startsWith(prefix));
}

/** Validated overrides (names, values, count, blocked names). Throws `invalid-params`. */
export function validateEnvOverrides(value: unknown, options: { platform: NodeJS.Platform }): Record<string, string> {
  if (value === undefined) {
    return {};
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BridgeFailure('invalid-params', 'env must be an object of strings');
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_ENV_ENTRIES) {
    throw new BridgeFailure('invalid-params', `env has more than ${MAX_ENV_ENTRIES} entries`);
  }
  const caseInsensitive = options.platform === 'win32';
  const result: Record<string, string> = {};
  for (const [name, entry] of entries) {
    if (!ENV_NAME.test(name)) {
      throw new BridgeFailure('invalid-params', `env name "${name.slice(0, 40)}" is not a valid variable name`);
    }
    if (startsWithAny(name, BLOCKED_OVERRIDES, caseInsensitive)) {
      throw new BridgeFailure('invalid-params', `env name "${name}" is reserved (VSCODE_*, ELECTRON_*, NODE_OPTIONS)`);
    }
    if (typeof entry !== 'string' || entry.length > MAX_ENV_VALUE_LENGTH || entry.includes('\u0000')) {
      throw new BridgeFailure('invalid-params', `env value of "${name}" must be a string of at most ${MAX_ENV_VALUE_LENGTH} characters without NUL`);
    }
    result[name] = entry;
  }
  return result;
}

/**
 * Inherited environment minus `VSCODE_*` / `ELECTRON_*` (this removes the host's own `ELECTRON_RUN_AS_NODE=1`, which
 * would turn any Electron program the board runs into a bare Node), plus the overrides. `kind: 'node'` sets
 * `ELECTRON_RUN_AS_NODE=1` last: without it `process.execPath` starts another VS Code.
 */
export function buildChildEnv(
  base: EnvMap,
  overrides: Record<string, string>,
  options: { kind: 'program' | 'node'; platform: NodeJS.Platform },
): Record<string, string> {
  const caseInsensitive = options.platform === 'win32';
  const env: Record<string, string> = {};
  const keyOf = new Map<string, string>(); // folded name -> the spelling kept in `env`
  const set = (name: string, value: string): void => {
    const folded = caseInsensitive ? name.toUpperCase() : name;
    const existing = keyOf.get(folded);
    if (existing !== undefined && existing !== name) {
      delete env[existing];
    }
    keyOf.set(folded, name);
    env[name] = value;
  };
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || startsWithAny(name, INTERNAL_PREFIXES, caseInsensitive)) {
      continue;
    }
    set(name, value);
  }
  for (const [name, value] of Object.entries(overrides)) {
    set(name, value);
  }
  if (options.kind === 'node') {
    set('ELECTRON_RUN_AS_NODE', '1');
  }
  return env;
}

/**
 * The environment of a `persephone.execute` job (Persephone's `board-process-environment.ts`): inherited minus the
 * `VSCODE_*` / `ELECTRON_*` families, then the board's `env` verbatim (no name refusal: Persephone has none), then
 * the node-job flags, then `PERSEPHONE_BOARD_DATA` last (a caller value is dropped first).
 */
export function buildJobEnv(
  base: EnvMap,
  overrides: Record<string, string>,
  options: { kind: 'program' | 'node'; platform: NodeJS.Platform; boardDataPath?: string },
): Record<string, string> {
  const caseInsensitive = options.platform === 'win32';
  const env: Record<string, string> = {};
  const keyOf = new Map<string, string>();
  const fold = (name: string): string => (caseInsensitive ? name.toUpperCase() : name);
  const set = (name: string, value: string): void => {
    const existing = keyOf.get(fold(name));
    if (existing !== undefined && existing !== name) {
      delete env[existing];
    }
    keyOf.set(fold(name), name);
    env[name] = value;
  };
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || startsWithAny(name, INTERNAL_PREFIXES, caseInsensitive)) {
      continue;
    }
    set(name, value);
  }
  for (const [name, value] of Object.entries(overrides)) {
    set(name, value);
  }
  if (options.kind === 'node') {
    set('ELECTRON_RUN_AS_NODE', '1');
    set('NODE_NO_WARNINGS', '1');
  }
  const dataName = 'PERSEPHONE_BOARD_DATA';
  const existing = keyOf.get(fold(dataName));
  if (existing !== undefined) {
    delete env[existing];
    keyOf.delete(fold(dataName));
  }
  if (options.boardDataPath !== undefined) {
    set(dataName, options.boardDataPath);
  }
  return env;
}
