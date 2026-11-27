// Board bridge wire protocol and the board API contract (the API reference is this file's JSDoc for now).
// Pure and shared by the host and webview bundles: no `vscode` import.

/** Version of the `window.boardApi` contract. Minor bump per added member, major per breaking change. */
export const BRIDGE_API_VERSION = '0.4.0';
/** Revision of the postMessage envelope. */
export const BRIDGE_PROTOCOL_VERSION = 1;
export const BRIDGE_CHANNEL = 'board';

export const THEME_KINDS = ['light', 'dark', 'high-contrast', 'high-contrast-light'] as const;
export type ThemeKind = (typeof THEME_KINDS)[number];

/** Flat lowercase feature names; each matches the `boardApi` member name. */
export const BOARD_FEATURES = ['state', 'theme', 'settings', 'document', 'fs', 'execute', 'network'] as const;
export type BoardFeature = (typeof BOARD_FEATURES)[number];
/** Features every board panel has; `settings` only when the board declares one, `document` is added for file-editor panels only. */
export const BASE_FEATURES = ['state', 'theme'] as const satisfies readonly BoardFeature[];

/** Host -> webview event names of the `document` feature. */
export const DOCUMENT_CHANGE_EVENT = 'document.change';
export const DOCUMENT_DIRTY_EVENT = 'document.dirty';
/** Host -> webview event of the `fs` feature: `{ watchId, changes, overflow }`. */
export const FS_CHANGE_EVENT = 'fs.change';
/** Host -> webview events of the `execute` feature: `{ id, stream, text }` and `{ id, result }`. */
export const EXECUTE_OUTPUT_EVENT = 'execute.output';
export const EXECUTE_EXIT_EVENT = 'execute.exit';
/** Host -> webview event of the `settings` feature: `{ changes: { id, value }[] }`. */
export const SETTINGS_CHANGE_EVENT = 'settings.change';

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
  /** Present iff `has("settings")`: the board declares at least one valid setting in its manifest. */
  readonly settings?: BoardSettings;
  /** Present iff `has("document")`; file-editor panels only (a board opened as a tab never has it). */
  readonly document?: BoardDocument;
  /** Present iff `has("fs")`: the board has an effective file-system scope (manifest request plus the user's grant). */
  readonly fs?: BoardFs;
  /** Present iff `has("execute")`: the board has an effective `execute` grant (manifest request plus the user's grant). */
  readonly execute?: BoardExecute;
  /** Present iff `has("network")`: the board has an effective `network` grant (manifest request plus the user's grant). */
  readonly network?: BoardNetwork;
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

export type BoardSettingValue = boolean | string | number;

/**
 * The board's own settings, declared in the manifest `settings` array (`id`, `type` boolean | string | number,
 * required `default`, optional `label`, `description`, `options`, `secret`). The user edits them on the Board
 * Settings page; no permission is needed. Values you never set read as the declared default. A `secret` setting
 * (string) is stored encrypted and is handed only to this board.
 */
export interface BoardSettings {
  /** Every declared id with its current value. */
  getAll(): Promise<Record<string, BoardSettingValue>>;
  /** `not-found` for an undeclared id. */
  get(id: string): Promise<BoardSettingValue>;
  /** Rejects with `invalid-params` for a wrong type, a value outside `options` or a non-finite number; `limit-exceeded` for a huge string. */
  set(id: string, value: BoardSettingValue): Promise<void>;
  /**
   * A value changed by someone other than this board instance (the settings page, another panel of the board), once
   * per changed id; no replay. Returns the unsubscribe function.
   */
  onChange(callback: (change: { id: string; value: BoardSettingValue }) => void): () => void;
  /** Opens the Board Settings page for this board; rejects with `not-found` while the page is not available. */
  openPage(): Promise<void>;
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
  /**
   * The file's board path (see {@link BoardFs}) in the workspace grammar: relative to the workspace folder, with
   * the folder name as first segment when several folders are open ("app/doc/notes.md"). Needs no permission.
   * Absent for an untitled document and for a file outside every workspace folder. Usable with `fs` only under
   * the scopes `workspace` and `full`.
   */
  path?: string;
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

/**
 * File access inside the board's scope (`fileSystem` in the manifest, as granted by the user).
 *
 * **Paths.** One grammar for every parameter and result, with `/` separators (a backslash is `invalid-params`).
 * Relative paths mean: scope `board` - relative to the board's own folder; scopes `workspace` and `full` -
 * relative to the workspace folder, or, with several folders open, "<folder name>/<path>" (see
 * `info().multiRoot`). `""` and `"."` are the root. Absolute paths ("/x/y", "C:/x/y") need scope `full`.
 * `..` is resolved lexically and may not climb above the root. A symbolic link that resolves outside the scope is
 * refused (`permission-denied`) wherever it appears. Error messages never contain an absolute path.
 * Results come back in the same form the methods accept, so a result can be passed back in.
 *
 * **Text.** UTF-8 only; a BOM is dropped on read and kept on write; line breaks are NOT normalised (parse with
 * `/\r?\n/`). Binary or invalid UTF-8 rejects with `not-text`. Reads and writes are limited to 8 MiB.
 */
export interface BoardFs {
  /** What this board may do. */
  info(): Promise<BoardFsInfo>;
  /** `undefined` when the path does not exist. */
  stat(path: string): Promise<BoardFsStat | undefined>;
  /** Entries of a folder, sorted by name (ordinal). Over 10 000 entries rejects with `limit-exceeded`. No `files.exclude`. */
  readDirectory(path: string): Promise<BoardFsEntry[]>;
  /**
   * Files only, sorted. `pattern` is a glob (`*`, `?`, `**`, `{a,b}`, `[x]`) relative to `options.base` (default: the
   * whole workspace; scope `board`: the board folder). The user's `files.exclude` applies unless `options.exclude`
   * is given (`[]` excludes nothing). Files under a symbolic link that leaves the scope are dropped.
   */
  findFiles(pattern: string, options?: BoardFsFindOptions): Promise<{ files: string[]; truncated: boolean }>;
  /** Strict UTF-8, BOM removed, line breaks as stored. `maxBytes` may only lower the 8 MiB cap. */
  readText(path: string, options?: { maxBytes?: number }): Promise<string>;
  /**
   * Needs `fileSystemWrite`; without it rejects with `permission-denied` (see `info().canWrite`). UTF-8, an existing
   * BOM is kept, the file is replaced. The parent folder must exist unless `createParents`. Paths in `.git`,
   * `.vscode`, `.claude`, `.boards` and files named `board-manifest.json` are refused. Does not go through VS Code's
   * document model (no undo): use `document.setText` for your own document.
   */
  writeText(path: string, text: string, options?: { createParents?: boolean }): Promise<{ size: number }>;
  /**
   * Watches a glob (recursive only through `**`). Changes arrive debounced and merged, as paths only. Disk events
   * only: unsaved editor buffers are invisible. Resolves when the watcher exists; returns the unsubscribe function.
   * At most 16 watchers per panel.
   */
  watch(pattern: string, callback: (batch: BoardFsChangeBatch) => void, options?: { base?: string }): Promise<() => void>;
  /**
   * Opens a file of the board's scope in a normal VS Code text editor (needs only read access). A missing path
   * rejects with `not-found`, a folder with `wrong-type`. No content crosses the bridge. Resolves once the editor is
   * shown.
   */
  openInEditor(path: string, options?: BoardFsOpenOptions): Promise<void>;
}

export interface BoardFsOpenOptions {
  /** Open in the editor group beside the board (default: the active group). */
  beside?: boolean;
  /** Open as a preview tab (default `false`). */
  preview?: boolean;
}

export interface BoardFsInfo {
  scope: 'board' | 'workspace' | 'full';
  canWrite: boolean;
  /** More than one workspace folder is open: paths start with the folder name. */
  multiRoot: boolean;
  /** Workspace folder names (scopes workspace / full); empty for scope board or no workspace. */
  folders: string[];
}

export interface BoardFsStat {
  type: 'file' | 'directory' | 'other';
  size: number;
  /** Milliseconds since the epoch. */
  mtime: number;
  symlink?: true;
}

export interface BoardFsEntry {
  name: string;
  type: 'file' | 'directory' | 'other';
  symlink?: true;
}

export interface BoardFsFindOptions {
  base?: string;
  exclude?: string[];
  /** Default 1000, at most 5000. */
  maxResults?: number;
}

export interface BoardFsChange {
  path: string;
  kind: 'created' | 'changed' | 'deleted';
}

export interface BoardFsChangeBatch {
  changes: BoardFsChange[];
  /** More changes happened than fit in `changes`: rescan. */
  overflow: boolean;
}

/**
 * Running programs and Node scripts on this computer (`execute` in the manifest, as granted by the user). A board
 * with this permission can run any program: grant it only to boards you trust.
 *
 * **Paths.** `cwd`, `script` and a relative `command` are board paths (the `fs` grammar: `/` separators, no `..`
 * above the root) under `options.root`: `"workspace"` (default; relative to the workspace folder, or
 * "<folder name>/<path>" with several folders open) or `"board"` (the board's own folder). Absolute `cwd` and
 * `script` are `permission-denied`; symbolic links that leave the root are refused. Default `cwd`: the board folder
 * for `root: "board"`; the workspace folder for `root: "workspace"` (no folder open: `not-found`; several:
 * `invalid-params`, pass a `cwd`). Error messages never contain an absolute path.
 *
 * **Lifetime.** Every process (and its children) is killed when the panel closes, when the page reloads and when
 * VS Code shuts the extension down. At most 8 runs per board are alive at once.
 *
 * **Environment.** The extension host's environment, minus `VSCODE_*` and `ELECTRON_*`, plus `options.env`
 * (names starting with `VSCODE_`, `ELECTRON_` and `NODE_OPTIONS` are refused). stdin is closed (or gets `input`).
 * Output is UTF-8 text.
 */
export interface BoardExecute {
  /** What this board can do here: platform, workspace shape, defaults and caps. Starts nothing. */
  info(): Promise<BoardExecuteInfo>;
  /**
   * Run a program. `shell: false` (default): `args` are passed as they are, no quoting; `command` is a bare name
   * (looked up on `PATH`; on Windows only `.exe`/`.com`), an absolute path, or a relative board path. `.cmd` and
   * `.bat` files need `shell: true`. `shell: true`: `command` is a whole command line for the platform shell
   * (`cmd.exe` / `/bin/sh`), the board does its own quoting, and `args` must be omitted.
   */
  run(command: string, args?: readonly string[], options?: BoardExecuteOptions): BoardExecuteRun;
  /** Run a Node script with VS Code's own Node (no installed Node needed). `script` is a board path under `root`. */
  runNode(script: string, args?: readonly string[], options?: BoardExecuteOptions): BoardExecuteRun;
}

export interface BoardExecuteOutputChunk {
  stream: 'stdout' | 'stderr';
  text: string;
}

export interface BoardExecuteOptions {
  /** Where board paths (`cwd`, a relative `command`, `script`) start. Default "workspace". */
  root?: 'workspace' | 'board';
  /** Board path of the working folder inside `root`. Default: the workspace folder (single-root) or the board folder. */
  cwd?: string;
  /** Extra environment variables on top of the inherited ones (strings only, at most 64). */
  env?: Record<string, string>;
  /** Written to stdin once, then stdin is closed. Without it stdin is closed at once. Max 1 MiB. */
  input?: string;
  /** Default 300000 (5 min), max 86400000. */
  timeoutMs?: number;
  /** Only for `run`. Default false. */
  shell?: boolean;
  /** Called with output as it arrives (batched; the order between the two streams is kept). */
  onOutput?: (chunk: BoardExecuteOutputChunk) => void;
  /** Also collect the text into the result (`stdout`, `stderr`; capped like the stream). Default false. */
  collect?: boolean;
}

export interface BoardExecuteRun {
  readonly id: string;
  /** Resolves when the run ended, whatever the exit code. Rejects (BoardBridgeError) when the host refused or could not start it. */
  readonly done: Promise<BoardExecuteResult>;
  /** Idempotent; resolves when the host has taken the request. `done` then reports `cancelled: true`. */
  cancel(): Promise<void>;
}

export interface BoardExecuteResult {
  /** null when the process was killed (cancel, timeout) or ended by a signal. On Windows a killed process reports 1: look at `cancelled` / `timedOut` first. */
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  cancelled: boolean;
  /** Output beyond 4 MiB of that stream was dropped (the process keeps running). */
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  durationMs: number;
  /** Present with `collect: true`. */
  stdout?: string;
  stderr?: string;
}

export interface BoardExecuteInfo {
  platform: string;
  /** Shell used by `shell: true` (`cmd.exe` | `/bin/sh`). */
  shell: string;
  /** A workspace folder is open (`root: "workspace"` needs one). */
  hasWorkspace: boolean;
  multiRoot: boolean;
  folders: string[];
  defaultTimeoutMs: number;
  maxTimeoutMs: number;
  maxOutputBytes: number;
  maxConcurrent: number;
}

/**
 * Internet access for boards (`network` in the manifest, as granted by the user): requests made by the extension host,
 * so no CORS. With `"internet"` the page itself cannot `fetch` (its CSP only allows display loads such as images and
 * fonts) and this is the only data path: it refuses loopback, private, link-local and similar addresses, checked after
 * DNS resolution on every redirect hop. With `"full"` any address is allowed and the page CSP allows `fetch` too.
 *
 * **Requests.** `http:` and `https:` only, no credentials in the URL. Text bodies only; at most 1 MiB. Headers named
 * `host`, `content-length`, `connection`, `cookie`, `origin`, `referer`, `accept-encoding`, `sec-*` and a few more
 * are refused (`invalid-params`, naming the header); `authorization` and custom headers pass. Default
 * `user-agent: PersephoneBoards/<version>`. Redirects are followed (at most 5); `authorization` is dropped on a
 * redirect to another origin. No cookie jar: `set-cookie` is not returned. Proxy settings are not used.
 *
 * **Responses.** Non-2xx statuses are responses, not errors. `body` is UTF-8 text (BOM stripped, invalid sequences
 * replaced). A body over `maxBytes` (default and maximum 4 MiB, counted after decompression) rejects with
 * `limit-exceeded`. Timeouts, connection, TLS and DNS failures reject with `io-error`; a refused address with
 * `permission-denied` (the address is not echoed). At most 6 requests per board are in flight.
 */
export interface BoardNetwork {
  /** What this board can do: mode and caps. Starts nothing. */
  info(): Promise<BoardNetworkInfo>;
  fetch(url: string, init?: BoardNetworkFetchInit): Promise<BoardNetworkResponse>;
}

export interface BoardNetworkInfo {
  mode: 'internet' | 'full';
  defaultTimeoutMs: number;
  maxTimeoutMs: number;
  maxResponseBytes: number;
  maxRequestBodyBytes: number;
  maxRedirects: number;
  maxConcurrent: number;
}

export interface BoardNetworkFetchInit {
  /** Default GET. GET HEAD POST PUT PATCH DELETE OPTIONS. */
  method?: string;
  headers?: Record<string, string>;
  /** A string, or an object sent as JSON (`content-type: application/json` unless set). Not for GET / HEAD. */
  body?: string | object;
  /** Default 30000, max 120000; spans all redirect hops. */
  timeoutMs?: number;
  /** Default and maximum 4 MiB; a call may only lower it. */
  maxBytes?: number;
  /** Aborting rejects with an error named `AbortError` and cancels the request on the host. */
  signal?: AbortSignal;
}

/** Wire fields of a host fetch answer. */
export interface BoardNetworkHostResponse {
  status: number;
  statusText: string;
  /** Lower-cased names, duplicates joined by `, `, no `set-cookie`. */
  headers: Record<string, string>;
  /** Final URL after redirects (never with credentials). */
  url: string;
  redirected: boolean;
  body: string;
}

export interface BoardNetworkResponse extends BoardNetworkHostResponse {
  /** `status` is 200-299. */
  ok: boolean;
  text(): string;
  /** Throws `SyntaxError` when the body is not JSON. */
  json(): unknown;
}

/** `network.fetch` wire params (the wrapper fills `id`). */
export interface BoardNetworkFetchParams {
  id: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
}
