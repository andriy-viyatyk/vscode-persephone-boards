// Pure rules for a board's exposed model (`persephone.aiVision`, US-043): what a registration may look like, how the
// untrusted shape is cleaned before an agent sees it, the notify limits, request timeouts and answer checks. No `vscode`,
// no `ai-vision` import: the shape is plain data here. Everything in a shape is board-written and untrusted.

export const MIN_SCHEMA_VERSION = 1;
/** Limits Persephone does not have: the shape is untrusted board data (documented as a VS Code difference). */
export const MAX_SHAPE_BYTES = 256 * 1024;
export const MAX_SHAPE_NODES = 2000;
export const MAX_SHAPE_DEPTH = 16;
export const MAX_ANSWER_BYTES = 1024 * 1024;
export const MAX_CHILDREN = 200;

export const MAX_NOTIFY_CHARS = 512;
export const NOTIFY_LIMIT = 5;
export const NOTIFY_WINDOW_MS = 60_000;

export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const MAX_REQUEST_TIMEOUT_MS = 120_000;

const MAX_NAME = 200;
const MAX_KIND = 100;
const MAX_SUMMARY = 500;
const MAX_SIGNATURE = 300;
const MAX_OVERVIEW = 2000;
const MAX_HELP = 8000;
const MAX_CAUTION = 200;

/** Prefix of every method's caution: the confirmation dialog must not be reassured by the board. */
export const CAUTION_PREFIX = 'Board-defined action (the description below was written by the board): ';
export const DEFAULT_CAUTION = 'Runs board code with the board\'s granted permissions (a board with "execute" can run commands).';

export type RawRecord = Record<string, unknown>;

export interface ShapeElement {
  name: string;
  purpose: string;
  where?: string;
  selector?: string;
  view?: string;
}

export interface ShapeMember {
  name: string;
  kind: 'property' | 'method';
  summary: string;
  signature?: string;
  caution?: string;
  writable?: boolean;
  hidden?: boolean;
  indexable?: boolean;
  timeoutMs?: number;
  node?: ShapeNode;
  item?: ShapeNode;
}

export interface ShapeNode {
  kind: string;
  summary: string;
  overview?: string;
  help?: string;
  members: ShapeMember[];
  elements?: ShapeElement[];
  indexable?: boolean;
  hasChildren?: boolean;
  item?: ShapeNode;
}

export interface Registration {
  schemaVersion: number;
  shape: { schemaVersion: number; root: ShapeNode };
  reason: 'register' | 'refresh';
}

function isRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: unknown, max: number): string {
  const text = typeof value === 'string' ? value : '';
  return text.length <= max ? text : `${text.slice(0, max)}...`;
}

function optionalClamp(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value !== '' ? clamp(value, max) : undefined;
}

class Budget {
  count = 0;
  constructor(readonly maxNodes: number) {}
  take(): void {
    if (++this.count > this.maxNodes) {
      throw new Error('too many nodes');
    }
  }
}

function sanitizeElements(value: unknown, budget: Budget): ShapeElement[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const out: ShapeElement[] = [];
  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.name !== 'string') {
      continue;
    }
    budget.take();
    const element: ShapeElement = { name: clamp(raw.name, MAX_NAME), purpose: clamp(raw.purpose, MAX_SUMMARY) };
    const where = optionalClamp(raw.where, MAX_SUMMARY);
    if (where !== undefined) {
      element.where = where;
    }
    const selector = optionalClamp(raw.selector, MAX_NAME);
    if (selector !== undefined) {
      element.selector = selector;
    }
    if (typeof raw.view === 'string') {
      element.view = clamp(raw.view, MAX_NAME);
    }
    out.push(element);
  }
  return out;
}

function sanitizeMember(raw: RawRecord, depth: number, budget: Budget): ShapeMember {
  budget.take();
  const kind = raw.kind === 'method' ? 'method' : 'property';
  const member: ShapeMember = { name: clamp(raw.name, MAX_NAME), kind, summary: clamp(raw.summary, MAX_SUMMARY) };
  const signature = optionalClamp(raw.signature, MAX_SIGNATURE);
  if (signature !== undefined) {
    member.signature = signature;
  }
  if (kind === 'method') {
    const own = optionalClamp(raw.caution, MAX_CAUTION);
    member.caution = `${CAUTION_PREFIX}${own ?? DEFAULT_CAUTION}`;
  } else {
    const own = optionalClamp(raw.caution, MAX_CAUTION);
    if (own !== undefined) {
      member.caution = `${CAUTION_PREFIX}${own}`;
    }
  }
  if (raw.writable === true) {
    member.writable = true;
  }
  if (raw.hidden === true) {
    member.hidden = true;
  }
  if (raw.indexable === true) {
    member.indexable = true;
  }
  if (typeof raw.timeoutMs === 'number' && Number.isFinite(raw.timeoutMs)) {
    member.timeoutMs = Math.min(Math.max(Math.floor(raw.timeoutMs), 1), MAX_REQUEST_TIMEOUT_MS);
  }
  if (isRecord(raw.node)) {
    member.node = sanitizeNode(raw.node, depth + 1, budget);
  }
  if (isRecord(raw.item)) {
    member.item = sanitizeNode(raw.item, depth + 1, budget);
  }
  return member;
}

function sanitizeNode(raw: RawRecord, depth: number, budget: Budget): ShapeNode {
  if (depth > MAX_SHAPE_DEPTH) {
    throw new Error('too deep');
  }
  budget.take();
  if (typeof raw.kind !== 'string' || typeof raw.summary !== 'string' || !Array.isArray(raw.members)) {
    throw new Error('not a node');
  }
  const node: ShapeNode = {
    kind: clamp(raw.kind, MAX_KIND),
    summary: clamp(raw.summary, MAX_SUMMARY),
    members: raw.members.filter(isRecord).map((member) => sanitizeMember(member, depth, budget)),
  };
  const overview = optionalClamp(raw.overview, MAX_OVERVIEW);
  if (overview !== undefined) {
    node.overview = overview;
  }
  const help = optionalClamp(raw.help, MAX_HELP);
  if (help !== undefined) {
    node.help = help;
  }
  const elements = sanitizeElements(raw.elements, budget);
  if (elements !== undefined) {
    node.elements = elements;
  }
  if (raw.indexable === true) {
    node.indexable = true;
  }
  if (raw.hasChildren === true) {
    node.hasChildren = true;
  }
  if (isRecord(raw.item)) {
    node.item = sanitizeNode(raw.item, depth + 1, budget);
  }
  return node;
}

/**
 * Validates and cleans one shape (a copy, whitelisted fields only): `shape.root` must carry a string `kind` and `summary`
 * and an array `members`; size, node count and depth are capped; every string is clamped; every method's caution
 * gets {@link CAUTION_PREFIX}. Throws when the shape is not acceptable.
 */
export function sanitizeShape(raw: unknown): { schemaVersion: number; root: ShapeNode } {
  if (!isRecord(raw) || typeof raw.schemaVersion !== 'number' || !(raw.schemaVersion >= MIN_SCHEMA_VERSION) || !isRecord(raw.root)) {
    throw new Error('not a shape');
  }
  const budget = new Budget(MAX_SHAPE_NODES);
  return { schemaVersion: Math.floor(raw.schemaVersion), root: sanitizeNode(raw.root, 1, budget) };
}

function jsonLength(value: unknown): number | undefined {
  try {
    const text = JSON.stringify(value);
    return typeof text === 'string' ? text.length : undefined;
  } catch {
    return undefined;
  }
}

/** The `register` payload `{ schemaVersion, shape, reason }`, validated and sanitised; `undefined` when it must be ignored. */
export function parseRegistration(data: unknown): Registration | undefined {
  if (!isRecord(data) || typeof data.schemaVersion !== 'number' || !(data.schemaVersion >= MIN_SCHEMA_VERSION)) {
    return undefined;
  }
  const size = jsonLength(data.shape);
  if (size === undefined || size > MAX_SHAPE_BYTES) {
    return undefined;
  }
  try {
    return {
      schemaVersion: Math.floor(data.schemaVersion),
      shape: sanitizeShape(data.shape),
      reason: data.reason === 'refresh' ? 'refresh' : 'register',
    };
  } catch {
    return undefined;
  }
}

/** Persephone's notify text rule: whitespace collapsed, empty ignored, cut to 512 characters (`...` after 509). */
export function normalizeNotify(data: unknown): string | undefined {
  const text = isRecord(data) ? data.text : undefined;
  if (typeof text !== 'string') {
    return undefined;
  }
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed === '') {
    return undefined;
  }
  return collapsed.length > MAX_NOTIFY_CHARS ? `${collapsed.slice(0, MAX_NOTIFY_CHARS - 3)}...` : collapsed;
}

/** At most {@link NOTIFY_LIMIT} per rolling {@link NOTIFY_WINDOW_MS}; one limiter per page. */
export class NotifyLimiter {
  private stamps: number[] = [];

  /** True when this notification is accepted (and counted). */
  accept(now: number): boolean {
    this.stamps = this.stamps.filter((stamp) => now - stamp < NOTIFY_WINDOW_MS && stamp <= now);
    if (this.stamps.length >= NOTIFY_LIMIT) {
      return false;
    }
    this.stamps.push(now);
    return true;
  }
}

export interface RequestTimeout {
  ms: number;
  /** Which level decided: the member's declared timeout, the default, or a clamp of the declared one. */
  level: 'declared by the member' | 'default' | 'clamped to the maximum';
}

export function clampTimeout(declared: unknown): RequestTimeout {
  if (typeof declared !== 'number' || !Number.isFinite(declared) || declared <= 0) {
    return { ms: DEFAULT_REQUEST_TIMEOUT_MS, level: 'default' };
  }
  const ms = Math.max(1, Math.floor(declared));
  if (ms > MAX_REQUEST_TIMEOUT_MS) {
    return { ms: MAX_REQUEST_TIMEOUT_MS, level: 'clamped to the maximum' };
  }
  return { ms, level: 'declared by the member' };
}

export type RemoteAnswer = { ok: true; result?: unknown; [key: string]: unknown } | { ok: false; error: string; code?: string };

/** The page's answer to `aiVision.request`: `{ ok: boolean }`, within {@link MAX_ANSWER_BYTES}. Throws a plain message otherwise. */
export function checkAnswer(answer: unknown): RemoteAnswer {
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') {
    throw new Error('The board answered an AiVision request with something that is not { ok }.');
  }
  const size = jsonLength(answer);
  if (size === undefined || size > MAX_ANSWER_BYTES) {
    throw new Error(`The board's AiVision answer is too large or cannot be read (limit ${MAX_ANSWER_BYTES} bytes).`);
  }
  if (answer.ok) {
    return answer as RemoteAnswer;
  }
  const code = typeof answer.code === 'string' && answer.code !== '' ? clamp(answer.code, 64) : undefined;
  return { ok: false, error: clamp(answer.error, 4000) || 'The AiVision request failed.', ...(code ? { code } : {}) };
}

/** `ai:children` result: an array of `{ segment, kind, summary }`, at most {@link MAX_CHILDREN}, strings clamped. */
export function sanitizeChildren(value: unknown): { segment: string; kind: string; summary: string }[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: { segment: string; kind: string; summary: string }[] = [];
  for (const raw of value) {
    if (out.length >= MAX_CHILDREN) {
      break;
    }
    if (isRecord(raw) && typeof raw.segment === 'string') {
      out.push({ segment: clamp(raw.segment, MAX_NAME), kind: clamp(raw.kind, MAX_KIND), summary: clamp(raw.summary, MAX_SUMMARY) });
    }
  }
  return out;
}

/** The first element declared under `name` anywhere in the shape (used for the `view` check). */
export function findElement(node: ShapeNode, name: string): ShapeElement | undefined {
  const found = node.elements?.find((element) => element.name === name);
  if (found) {
    return found;
  }
  for (const member of node.members) {
    for (const child of [member.node, member.item]) {
      const hit = child ? findElement(child, name) : undefined;
      if (hit) {
        return hit;
      }
    }
  }
  return node.item ? findElement(node.item, name) : undefined;
}
