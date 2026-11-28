// The page commands (`snapshot`, `click`, `type`, `waitFor`, `eval`) shared by the host and the webview bundle:
// names, argument and result types, error codes, caps and the argument parsers. Pure: no `vscode`, no DOM.

export const PAGE_COMMANDS = ['snapshot', 'click', 'type', 'waitFor', 'eval'] as const;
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
  timeoutMs?: number;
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

export function parseTargetArgs(raw: unknown): TargetArgs {
  return { target: requiredString(asRecord(raw, 'click'), 'target', MAX_SELECTOR_CHARS) };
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
  timeoutMs: number;
}
export function parseWaitForArgs(raw: unknown): ParsedWaitForArgs {
  const record = asRecord(raw, 'waitFor');
  const text = optionalString(record, 'text', MAX_TEXT_ARG_CHARS);
  const selector = optionalString(record, 'selector', MAX_SELECTOR_CHARS);
  if ((text === undefined || text === '') && (selector === undefined || selector === '')) {
    return bad('waitFor needs "text" or "selector"');
  }
  return {
    ...(text !== undefined && text !== '' ? { text } : {}),
    ...(selector !== undefined && selector !== '' ? { selector } : {}),
    gone: optionalBoolean(record, 'gone') ?? false,
    timeoutMs: clampedNumber(record, 'timeoutMs', 1, WAIT_MAX_MS, WAIT_DEFAULT_MS),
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
