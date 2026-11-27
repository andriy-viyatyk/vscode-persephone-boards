// Board bridge wire protocol and the board API contract (the API reference is this file's JSDoc for now).
// Pure and shared by the host and webview bundles: no `vscode` import.

/** Version of the `window.boardApi` contract. Minor bump per added member, major per breaking change. */
export const BRIDGE_API_VERSION = '0.1.0';
/** Revision of the postMessage envelope. */
export const BRIDGE_PROTOCOL_VERSION = 1;
export const BRIDGE_CHANNEL = 'board';

export const THEME_KINDS = ['light', 'dark', 'high-contrast', 'high-contrast-light'] as const;
export type ThemeKind = (typeof THEME_KINDS)[number];

/** Flat lowercase feature names; each matches the `boardApi` member name. */
export const BOARD_FEATURES = ['state', 'theme'] as const;
export type BoardFeature = (typeof BOARD_FEATURES)[number];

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
