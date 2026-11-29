// Board bridge wire protocol: the postMessage envelope, the wire methods and events of `window.persephone`, and the
// types they carry. The board-facing API reference is doc/persephone-subset.md.
// Pure and shared by the host and webview bundles: no `vscode` import.

/** Revision of the postMessage envelope. */
export const BRIDGE_PROTOCOL_VERSION = 1;
export const BRIDGE_CHANNEL = 'board';

export const THEME_KINDS = ['light', 'dark', 'high-contrast', 'high-contrast-light'] as const;
export type ThemeKind = (typeof THEME_KINDS)[number];

/** Host -> webview event of the `settings` feature: `{ changes: { id, value }[] }`. */
export const SETTINGS_CHANGE_EVENT = 'settings.change';

/** Wire methods of `window.persephone` (US-039). The names are prefixed so they never clash with the page-start and state methods. */
export const PERSEPHONE_METHODS = {
  settingsGet: 'persephone.settings.get',
  varGet: 'persephone.var.get',
  varSet: 'persephone.var.set',
  varList: 'persephone.var.list',
  varKeys: 'persephone.var.keys',
  varDelete: 'persephone.var.delete',
  notify: 'persephone.notify',
  clipboardWriteText: 'persephone.clipboard.writeText',
  /** Handshake (US-040): the hosted file path, whether `host.*` is live and the page visibility. */
  init: 'persephone.init',
  /** `setBoardBusy` (US-065), fire-and-forget, params `{ busy: boolean }`. */
  setBusy: 'persephone.busy',
  hostContent: 'persephone.host.content',
  hostSetContent: 'persephone.host.setContent',
  hostSave: 'persephone.host.save',
  /** Files and opening (US-041). */
  readFile: 'persephone.readFile',
  writeFile: 'persephone.writeFile',
  trashFile: 'persephone.trashFile',
  listFolder: 'persephone.listFolder',
  watch: 'persephone.watch',
  unwatch: 'persephone.unwatch',
  getFileAccess: 'persephone.getFileAccess',
  openFileDialog: 'persephone.openFileDialog',
  saveFileDialog: 'persephone.saveFileDialog',
  openFolderDialog: 'persephone.openFolderDialog',
  rememberFolder: 'persephone.rememberFolder',
  rememberFile: 'persephone.rememberFile',
  openRawLink: 'persephone.openRawLink',
  openContent: 'persephone.openContent',
  /** Processes and network (US-042). */
  executeStart: 'persephone.execute.start',
  executeStdin: 'persephone.execute.stdin',
  executeEndStdin: 'persephone.execute.endStdin',
  executeKill: 'persephone.execute.kill',
  executeAck: 'persephone.execute.ack',
  executeJobs: 'persephone.execute.jobs',
  fetch: 'persephone.fetch',
  fetchAbort: 'persephone.fetch.abort',
  /** `persephone.call(path, options?)` over the agent call tree (US-054). */
  call: 'persephone.call',
} as const;

/** Persephone's dead-port guard for `persephone.call` (`BOARD_CALL_DEAD_PORT_GUARD_MS`): the page's own deadline; the real one is the host's. */
export const PERSEPHONE_CALL_GUARD_MS = 2_147_000_000;

/**
 * Host -> webview event of `persephone.execute`: output as `{ jobId, kind: 'stdout' | 'stderr', chunk }` and the end as
 * `{ jobId, kind: 'exit', code, signal }`. A spawn-level `error` is never an event: it is the `start` rejection.
 * `chunk` is base64 text (`src/webview/persephone/bytes.ts`) or a `Uint8Array`, see `HOST_BYTES_AS_BASE64`.
 */
export const PERSEPHONE_EXECUTE_EVENT = 'persephone.execute.event';

/**
 * Host -> page binary payloads (process output, response bodies) travel as `Uint8Array` (VS Code documents typed-array
 * support in `Webview.postMessage`); the real-webview test of US-042 verifies it, and flipping this flag switches the
 * whole feature to base64 text. Page -> host binary (stdin, request bodies) is always base64: US-041 found webview ->
 * host messages are JSON only (`src/webview/persephone/bytes.ts`).
 */
export const HOST_BYTES_AS_BASE64 = false;

export type PersephoneExecuteEvent =
  | { jobId: string; kind: 'stdout' | 'stderr'; chunk: string | Uint8Array }
  | { jobId: string; kind: 'exit'; code: number | null; signal: string | null };

/** One entry of `persephone.execute.jobs`. */
export interface PersephoneJobInfo {
  jobId: string;
  command: string;
  name?: string;
}

/** Answer of `persephone.fetch` (headers lower-cased, duplicates joined, no `set-cookie`; `body` is `null` for no body). */
export interface PersephoneFetchAnswer {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string | Uint8Array | null;
}

/** Host -> webview event of `persephone.watch`: `{ watchId, batch: PathWatchBatch }`. */
export const PERSEPHONE_WATCH_EVENT = 'persephone.watch';
/** The largest `setTimeout` delay: the request timeout of calls that block on a person (dialogs, modals). */
export const NO_TIMEOUT_MS = 2_147_483_647;
/** Largest file the bridge reads or writes in one call (documented VS Code board limit; Persephone has none). */
export const MAX_FILE_BYTES = 64 * 1024 * 1024;

/** What `persephone.watch` callbacks receive (Persephone's `PathWatchBatch`). */
export interface PathWatchBatch {
  changes: Array<{ path: string; type: 'created' | 'changed' | 'deleted' }>;
  rescan?: true;
  ended?: 'removed' | 'error' | 'revoked';
}

/** Host -> webview events of `window.persephone` (US-040). */
export const PERSEPHONE_CONTENT_EVENT = 'persephone.host.contentChanged';
export const PERSEPHONE_VISIBILITY_EVENT = 'persephone.page.visibility';

/** Reply of `persephone.init`. */
export interface PersephoneInit {
  filePath?: string;
  contentHost: boolean;
  visible: boolean;
  /** The board's busy flag (US-065): survives a reload of the page. */
  busy: boolean;
}

/** Reply of `persephone.host.content`: the document text as VS Code holds it (own EOL, not normalised). */
export interface PersephoneContent {
  content: string;
  language: string;
  version: number;
}

/** Payload of `persephone.host.contentChanged`; `tooLarge` carries no content. */
export interface PersephoneContentChange {
  content?: string;
  language: string;
  version: number;
  tooLarge?: true;
}

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/**
 * `permission-denied`: the method needs a permission the board does not hold right now. The message
 * says why (not requested in the manifest, not granted, denied for this session, or Restricted Mode).
 * `fs` also uses it for a path outside the board's scope.
 * `not-found`: the file or folder does not exist (or no workspace folder is open). `wrong-type`: a file where a
 * folder was needed or the reverse. `not-text`: the file is binary or not valid UTF-8. `io-error`: the operating
 * system refused or failed the operation.
 */
export type BridgeErrorCode =
  | 'unknown-method'
  | 'invalid-params'
  | 'permission-denied'
  | 'limit-exceeded'
  | 'not-found'
  | 'wrong-type'
  | 'not-text'
  | 'io-error'
  | 'internal';

export interface BridgeError {
  code: BridgeErrorCode;
  message: string;
  /** The Persephone `.code` of a coded failure (`board-vars-unavailable`, ...); absent for a plain error. */
  boardCode?: string;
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

/** An error with a protocol code; thrown by handlers and validators, mapped to a response by the bridge. */
export class BridgeFailure extends Error {
  constructor(
    readonly code: BridgeErrorCode,
    message: string,
    /** The Persephone `.code` the page shim puts on the `Error` it throws; omit for a plain error. */
    readonly boardCode?: string,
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
