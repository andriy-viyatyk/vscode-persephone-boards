// The page commands (`snapshot`, `click`, `type`, `pressKey`, `select`, `check`, `uncheck`, `waitFor`, `eval`) shared by the host and the webview bundle:
// names, argument and result types, error codes, caps and the argument parsers. Pure: no `vscode`, no DOM.

export const PAGE_COMMANDS = ['snapshot', 'click', 'type', 'pressKey', 'select', 'check', 'uncheck', 'waitFor', 'eval'] as const;
export type PageCommandName = (typeof PAGE_COMMANDS)[number];

export const SNAPSHOT_DEFAULT_MAX_LENGTH = 8000;
export const SNAPSHOT_MAX_LENGTH = 40_000;
export const SNAPSHOT_DEFAULT_MAX_DEPTH = 12;
export const SNAPSHOT_MAX_DEPTH = 40;
export const MAX_REFS = 300;
export const MAX_NODE_VISITS = 100_000;
export const EVAL_RESULT_MAX = 8000;
export const WAIT_DEFAULT_MS = 5000;
export const WAIT_MAX_MS = 30_000;
/** The host waits this much longer than the page-side timeout, so the page's own `timeout` answer wins the race. */
export const HOST_TIMEOUT_MARGIN_MS = 2000;
export const MAX_CODE_CHARS = 100_000;
export const MAX_TEXT_ARG_CHARS = 100_000;
export const MAX_SELECTOR_CHARS = 1000;
export const MAX_SELECT_VALUES = 50;
export const MAX_KEY_CHARS = 100;
export const CLICK_COUNT_MAX = 3;

export const MODIFIER_NAMES = ['Alt', 'Control', 'Meta', 'Shift'] as const;
export type ModifierName = (typeof MODIFIER_NAMES)[number];
export const CLICK_BUTTONS = ['left', 'right', 'middle'] as const;
export type ClickButton = (typeof CLICK_BUTTONS)[number];
export const WAIT_STATES = ['attached', 'detached', 'visible', 'hidden'] as const;
export type WaitState = (typeof WAIT_STATES)[number];

/** `e1`, `e42`: a ref issued by the last snapshot. Anything else is a CSS selector. */
export const REF_PATTERN = /^e[1-9]\d{0,5}$/;

/** Codes the page (and the host wrapper) report. The debug channel's own codes pass through unchanged. */
export const PAGE_ERROR_CODES = [
  'invalid-params',
  'invalid-selector',
  'no-snapshot',
  'stale-ref',
  'not-found',
  'not-visible',
  'disabled',
  'not-editable',
  'external-link',
  'not-checkable',
  'not-selectable',
  'state-unchanged',
  'timeout',
  'eval-error',
  'eval-syntax',
  'eval-unavailable',
  'unknown-command',
  'internal',
  'no-answer',
  'page-reloaded',
  'page-closed',
  'page-unavailable',
] as const;
export type PageCommandErrorCode = (typeof PAGE_ERROR_CODES)[number];

/** The one error type of the page commands, thrown on the page and by the host wrapper. */
export class PageCommandError extends Error {
  constructor(
    readonly code: PageCommandErrorCode | (string & {}),
    message: string,
  ) {
    super(message);
    this.name = 'PageCommandError';
  }
}

export interface SnapshotArgs {
  selector?: string;
  maxDepth?: number;
  maxLength?: number;
}
export interface TargetArgs {
  target: string;
}
export interface ClickArgs {
  target: string;
  button?: ClickButton;
  clickCount?: number;
  modifiers?: ModifierName[];
  force?: boolean;
}
export interface PressKeyArgs {
  key: string;
  target?: string;
}
export interface SelectArgs {
  target: string;
  values: string | string[];
}
export interface TypeArgs {
  target: string;
  text: string;
  submit?: boolean;
  clear?: boolean;
}
export interface WaitForArgs {
  text?: string;
  selector?: string;
  gone?: boolean;
  state?: WaitState;
  textGone?: string;
  timeoutMs?: number;
  timeout?: number;
}
export interface EvalArgs {
  code: string;
  timeoutMs?: number;
}

export interface SnapshotResult {
  text: string;
  refs: number;
  truncated: boolean;
  title: string;
}
export interface ClickResult {
  ok: true;
  target: string;
  matches?: number;
}
export interface PressKeyResult {
  ok: true;
  key: string;
  target: string;
  matches?: number;
  /** After Tab: the element that now has focus, or `null` when nothing is tabbable. */
  focused?: string | null;
}
export interface SelectResult {
  ok: true;
  target: string;
  matches?: number;
  /** Values of the selected options (at most 20). */
  selected: string[];
}
export interface CheckResult {
  ok: true;
  target: string;
  matches?: number;
  checked: boolean;
  changed: boolean;
}
export interface TypeResult {
  ok: true;
  target: string;
  matches?: number;
  /** Length of the resulting value; the typed text itself is never echoed. */
  valueLength: number;
}
export interface WaitForResult {
  ok: true;
  elapsedMs: number;
}
export interface EvalResult {
  type: string;
  text: string;
  truncated: boolean;
}

function bad(message: string): never {
  throw new PageCommandError('invalid-params', message);
}

function asRecord(raw: unknown, what: string): Record<string, unknown> {
  if (raw === undefined || raw === null) {
    return {};
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return bad(`${what}: arguments must be an object`);
  }
  return raw as Record<string, unknown>;
}

function optionalString(record: Record<string, unknown>, key: string, max: number): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    return bad(`"${key}" must be a string`);
  }
  if (value.length > max) {
    return bad(`"${key}" is longer than ${max} characters`);
  }
  return value;
}

function requiredString(record: Record<string, unknown>, key: string, max: number, allowEmpty = false): string {
  const value = optionalString(record, key, max);
  if (value === undefined || (!allowEmpty && value === '')) {
    return bad(`"${key}" is required`);
  }
  return value;
}

function optionalBoolean(record: Record<string, unknown>, key: string): boolean | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  return typeof value === 'boolean' ? value : bad(`"${key}" must be a boolean`);
}

/** A number option clamped into `[min, max]` (floored); a non-number is rejected. */
function clampedNumber(record: Record<string, unknown>, key: string, min: number, max: number, fallback: number): number {
  const value = record[key];
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return bad(`"${key}" must be a finite number`);
  }
  return Math.min(max, Math.max(min, Math.floor(value)));
}

export interface ParsedSnapshotArgs {
  selector?: string;
  maxDepth: number;
  maxLength: number;
}
export function parseSnapshotArgs(raw: unknown): ParsedSnapshotArgs {
  const record = asRecord(raw, 'snapshot');
  const selector = optionalString(record, 'selector', MAX_SELECTOR_CHARS);
  return {
    ...(selector !== undefined && selector !== '' ? { selector } : {}),
    maxDepth: clampedNumber(record, 'maxDepth', 1, SNAPSHOT_MAX_DEPTH, SNAPSHOT_DEFAULT_MAX_DEPTH),
    maxLength: clampedNumber(record, 'maxLength', 200, SNAPSHOT_MAX_LENGTH, SNAPSHOT_DEFAULT_MAX_LENGTH),
  };
}

export function parseTargetArgs(raw: unknown, what = 'click'): TargetArgs {
  return { target: requiredString(asRecord(raw, what), 'target', MAX_SELECTOR_CHARS) };
}

export interface ParsedClickArgs {
  target: string;
  button?: ClickButton;
  clickCount?: number;
  modifiers?: ModifierName[];
  force?: boolean;
}
/** The target plus the click options that were given (none given: exactly `{ target }`, the plain click). */
export function parseClickArgs(raw: unknown): ParsedClickArgs {
  const record = asRecord(raw, 'click');
  const parsed: ParsedClickArgs = { target: requiredString(record, 'target', MAX_SELECTOR_CHARS) };
  const button = record.button;
  if (button !== undefined && button !== null) {
    if (typeof button !== 'string' || !(CLICK_BUTTONS as readonly string[]).includes(button)) {
      return bad(`"button" must be one of ${CLICK_BUTTONS.join(', ')}`);
    }
    parsed.button = button as ClickButton;
  }
  const count = record.clickCount;
  if (count !== undefined && count !== null) {
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > CLICK_COUNT_MAX) {
      return bad(`"clickCount" must be an integer from 1 to ${CLICK_COUNT_MAX}`);
    }
    parsed.clickCount = count;
  }
  const modifiers = record.modifiers;
  if (modifiers !== undefined && modifiers !== null) {
    if (!Array.isArray(modifiers)) {
      return bad(`"modifiers" must be an array of ${MODIFIER_NAMES.join(', ')}`);
    }
    const list: ModifierName[] = [];
    for (const modifier of modifiers) {
      if (typeof modifier !== 'string' || !(MODIFIER_NAMES as readonly string[]).includes(modifier)) {
        return bad(`"modifiers" entries must be one of ${MODIFIER_NAMES.join(', ')}`);
      }
      if (!list.includes(modifier as ModifierName)) {
        list.push(modifier as ModifierName);
      }
    }
    if (list.length > 0) {
      parsed.modifiers = list;
    }
  }
  const force = optionalBoolean(record, 'force');
  if (force !== undefined) {
    parsed.force = force;
  }
  return parsed;
}

export interface ParsedPressKeyArgs {
  key: string;
  target?: string;
}
/** The chord itself is validated by `parseKeyChord` (`pageKeyTable.ts`), which the host wrapper and the page both call. */
export function parsePressKeyArgs(raw: unknown): ParsedPressKeyArgs {
  const record = asRecord(raw, 'pressKey');
  const target = optionalString(record, 'target', MAX_SELECTOR_CHARS);
  return {
    key: requiredString(record, 'key', MAX_KEY_CHARS),
    ...(target !== undefined && target !== '' ? { target } : {}),
  };
}

export interface ParsedSelectArgs {
  target: string;
  values: string[];
}
export function parseSelectArgs(raw: unknown): ParsedSelectArgs {
  const record = asRecord(raw, 'select');
  const target = requiredString(record, 'target', MAX_SELECTOR_CHARS);
  const values = record.values;
  const list = typeof values === 'string' ? [values] : values;
  if (!Array.isArray(list) || list.length === 0) {
    return bad('"values" must be a string or a non-empty array of strings');
  }
  if (list.length > MAX_SELECT_VALUES) {
    return bad(`"values" has more than ${MAX_SELECT_VALUES} entries`);
  }
  for (const value of list) {
    if (typeof value !== 'string' || value.length > MAX_TEXT_ARG_CHARS) {
      return bad('"values" entries must be strings');
    }
  }
  return { target, values: list as string[] };
}

export function parseCheckArgs(raw: unknown, what: 'check' | 'uncheck' = 'check'): TargetArgs {
  return parseTargetArgs(raw, what);
}

export interface ParsedTypeArgs {
  target: string;
  text: string;
  submit: boolean;
  clear: boolean;
}
export function parseTypeArgs(raw: unknown): ParsedTypeArgs {
  const record = asRecord(raw, 'type');
  return {
    target: requiredString(record, 'target', MAX_SELECTOR_CHARS),
    text: requiredString(record, 'text', MAX_TEXT_ARG_CHARS, true),
    submit: optionalBoolean(record, 'submit') ?? false,
    clear: optionalBoolean(record, 'clear') ?? true,
  };
}

export interface ParsedWaitForArgs {
  text?: string;
  selector?: string;
  gone: boolean;
  state?: WaitState;
  timeoutMs: number;
}
/**
 * Accepts the extension's `{ text, selector, gone, timeoutMs }` and Persephone's spellings: `state` (needs a selector),
 * `textGone` (= text + gone) and `timeout` (= timeoutMs). Conflicting spellings are refused.
 */
export function parseWaitForArgs(raw: unknown): ParsedWaitForArgs {
  const record = asRecord(raw, 'waitFor');
  if (record.time !== undefined && record.time !== null) {
    return bad('"time" is not supported; wait on a condition (text, selector, state)');
  }
  const textGone = optionalString(record, 'textGone', MAX_TEXT_ARG_CHARS);
  let text = optionalString(record, 'text', MAX_TEXT_ARG_CHARS);
  const selector = optionalString(record, 'selector', MAX_SELECTOR_CHARS);
  let gone = optionalBoolean(record, 'gone') ?? false;
  const stateRaw = record.state;
  let state: WaitState | undefined;
  if (stateRaw !== undefined && stateRaw !== null) {
    if (typeof stateRaw !== 'string' || !(WAIT_STATES as readonly string[]).includes(stateRaw)) {
      return bad(`"state" must be one of ${WAIT_STATES.join(', ')}`);
    }
    state = stateRaw as WaitState;
  }
  if (textGone !== undefined && textGone !== '') {
    if (text !== undefined && text !== '') {
      return bad('use either "text" or "textGone", not both');
    }
    if (record.gone === false) {
      return bad('"textGone" already means gone; drop "gone: false"');
    }
    text = textGone;
    gone = true;
  }
  if (state !== undefined) {
    if (selector === undefined || selector === '') {
      return bad('"state" needs a "selector"');
    }
    if (record.gone === true) {
      return bad('use state: "hidden" or "detached" instead of "gone"');
    }
  }
  if ((text === undefined || text === '') && (selector === undefined || selector === '')) {
    return bad('waitFor needs "text" or "selector" (or "textGone")');
  }
  let timeoutMs = clampedNumber(record, 'timeoutMs', 1, WAIT_MAX_MS, WAIT_DEFAULT_MS);
  if (record.timeout !== undefined && record.timeout !== null) {
    const alias = clampedNumber(record, 'timeout', 1, WAIT_MAX_MS, WAIT_DEFAULT_MS);
    if (record.timeoutMs !== undefined && record.timeoutMs !== null && alias !== timeoutMs) {
      return bad('"timeout" and "timeoutMs" differ; give one of them');
    }
    timeoutMs = alias;
  }
  return {
    ...(text !== undefined && text !== '' ? { text } : {}),
    ...(selector !== undefined && selector !== '' ? { selector } : {}),
    gone,
    ...(state !== undefined ? { state } : {}),
    timeoutMs,
  };
}

export interface ParsedEvalArgs {
  code: string;
  timeoutMs: number;
}
export function parseEvalArgs(raw: unknown): ParsedEvalArgs {
  const record = asRecord(raw, 'eval');
  return {
    code: requiredString(record, 'code', MAX_CODE_CHARS),
    timeoutMs: clampedNumber(record, 'timeoutMs', 1, WAIT_MAX_MS, WAIT_DEFAULT_MS),
  };
}
