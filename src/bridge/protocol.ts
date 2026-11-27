// Board bridge wire protocol and the board API contract (the API reference is this file's JSDoc for now).
// Pure and shared by the host and webview bundles: no `vscode` import.

/** Version of the `window.boardApi` contract. Minor bump per added member, major per breaking change. */
export const BRIDGE_API_VERSION = '0.2.0';
/** Revision of the postMessage envelope. */
export const BRIDGE_PROTOCOL_VERSION = 1;
export const BRIDGE_CHANNEL = 'board';

export const THEME_KINDS = ['light', 'dark', 'high-contrast', 'high-contrast-light'] as const;
export type ThemeKind = (typeof THEME_KINDS)[number];

/** Flat lowercase feature names; each matches the `boardApi` member name. */
export const BOARD_FEATURES = ['state', 'theme', 'document'] as const;
export type BoardFeature = (typeof BOARD_FEATURES)[number];
/** Features every board panel has; `document` is added for file-editor panels only. */
export const BASE_FEATURES = ['state', 'theme'] as const satisfies readonly BoardFeature[];

/** Host -> webview event names of the `document` feature. */
export const DOCUMENT_CHANGE_EVENT = 'document.change';
export const DOCUMENT_DIRTY_EVENT = 'document.dirty';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export type BridgeErrorCode = 'unknown-method' | 'invalid-params' | 'permission-denied' | 'limit-exceeded' | 'internal';

export interface BridgeError {
  code: BridgeErrorCode;
  message: string;
}

/** webview -> host */
export interface BridgeRequest {
  channel: typeof BRIDGE_CHANNEL;
  v: typeof BRIDGE_PROTOCOL_VERSION;
  id: number;
  method: string;
  params?: unknown;
}

/** host -> webview, answers exactly one request */
export interface BridgeResponse {
  channel: typeof BRIDGE_CHANNEL;
  v: typeof BRIDGE_PROTOCOL_VERSION;
  id: number;
  result?: unknown;
  error?: BridgeError;
}

/** host -> webview, no id */
export interface BridgeEvent {
  channel: typeof BRIDGE_CHANNEL;
  v: typeof BRIDGE_PROTOCOL_VERSION;
  event: string;
  data?: unknown;
}

/** What the host writes into `<meta name="board-boot">` so the first read is synchronous. */
export interface BootContext {
  v: typeof BRIDGE_PROTOCOL_VERSION;
  version: string;
  features: BoardFeature[];
  themeKind: ThemeKind;
}

/** An error with a protocol code; thrown by handlers and validators, mapped to a response by the bridge. */
export class BridgeFailure extends Error {
  constructor(
    readonly code: BridgeErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BridgeFailure';
  }
}

function isEnvelope(message: unknown): message is Record<string, unknown> {
  if (!message || typeof message !== 'object') {
    return false;
  }
  const record = message as Record<string, unknown>;
  return record.channel === BRIDGE_CHANNEL && record.v === BRIDGE_PROTOCOL_VERSION;
}

export function isRequest(message: unknown): message is BridgeRequest {
  return isEnvelope(message) && Number.isInteger(message.id) && typeof message.method === 'string';
}

export function isResponse(message: unknown): message is BridgeResponse {
  return isEnvelope(message) && Number.isInteger(message.id) && typeof message.method !== 'string';
}

export function isEvent(message: unknown): message is BridgeEvent {
  return isEnvelope(message) && typeof message.event === 'string' && !('id' in message);
}

export function isThemeKind(value: unknown): value is ThemeKind {
  return typeof value === 'string' && (THEME_KINDS as readonly string[]).includes(value);
}

export function isBoardFeature(value: unknown): value is BoardFeature {
  return typeof value === 'string' && (BOARD_FEATURES as readonly string[]).includes(value);
}

/** The board-facing API (`window.boardApi`). A capability that is not implemented has no member and `has()` is false. */
export interface BoardApi {
  readonly version: string;
  readonly host: 'vscode';
  readonly features: readonly string[];
  has(feature: string): boolean;
  /** Present iff `has("theme")`. */
  readonly theme?: BoardTheme;
  /** Present iff `has("state")`. */
  readonly state?: BoardState;
  /** Present iff `has("document")`; file-editor panels only (a board opened as a tab never has it). */
  readonly document?: BoardDocument;
}

export interface BoardTheme {
  /** Always current. */
  readonly kind: ThemeKind;
  /** Replays the current kind on subscribe; returns the unsubscribe function. */
  onChange(callback: (kind: ThemeKind) => void): () => void;
}

/** Persisted per-board JSON key/value storage (kept host-side; survives closing the panel and reloads). */
export interface BoardState {
  get(key: string): Promise<JsonValue | undefined>;
  set(key: string, value: JsonValue): Promise<void>;
  delete(key: string): Promise<boolean>;
  keys(): Promise<string[]>;
}

/** The one text document a board is the editor of. Line breaks are "
" in both directions. */
export interface BoardDocument {
  /** Snapshot of the document metadata. */
  info(): Promise<BoardDocumentInfo>;
  /** Whole text with "
" line breaks. Over the size cap: rejects with `limit-exceeded`. */
  getText(): Promise<string>;
  /** Replace the whole text as ONE undoable edit. Same text is a no-op: nothing changes, nothing dirties. */
  setText(text: string): Promise<{ changed: boolean; version: number }>;
  /**
   * Saves the document; resolves false when the save failed or was cancelled. On an untitled document this may
   * open Save As and wait for the user (the 30 s request timeout can fire first; the save still happens).
   */
  save(): Promise<boolean>;
  /** Text changed by someone other than this board instance (no replay). Returns the unsubscribe function. */
  onChange(callback: (change: BoardDocumentChange) => void): () => void;
  /** `isDirty` changed: edit, save, revert, undo to clean (no replay). Returns the unsubscribe function. */
  onDirtyChange(callback: (isDirty: boolean) => void): () => void;
}

export interface BoardDocumentInfo {
  /** Basename only, e.g. "shopping.todo". */
  fileName: string;
  languageId: string;
  isUntitled: boolean;
  isDirty: boolean;
  /** VS Code document version. */
  version: number;
  /** What VS Code writes on save. */
  eol: 'lf' | 'crlf';
}

export interface BoardDocumentChange {
  version: number;
  /** 'edit' is anything else: another editor, revert, external file reload. */
  reason: 'edit' | 'undo' | 'redo';
  /** "
" line breaks; absent when `tooLarge`. */
  text?: string;
  tooLarge?: boolean;
}
