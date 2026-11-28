// One job: one live board page as the host sees it: identity, visibility, load state, its debug buffer and a
// handle to ask the page something. Built by `PageRegistry`; owners call `noteReload` / `dispose`.
import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BridgeErrorInfo } from '../bridge/boardBridge';
import type { EnsureMode } from '../permissions/permissionService';
import { DebugBuffer, type ReadOptions, type ReadResult } from './debugBuffer';
import { MAX_TEXT_CHARS, clampText, type DebugLevel } from './debugProtocol';
import { DebugRequestTracker, REAL_REQUEST_TIMERS, type RequestTimers } from './debugRequests';
import { PageApp, type PageAppLib } from './pageApp';
import { PageDebugChannel, type DebugWebview } from './pageDebugChannel';

export type PageKind = 'tab' | 'editor' | 'view';

export interface PageRegistration {
  entry: BoardEntry;
  kind: PageKind;
  /** The edited document (editors). */
  file?: vscode.Uri;
  /** The slot id (views). */
  slot?: string;
  webview: DebugWebview;
  /** The panel or view itself; read on demand. */
  visibility?: { readonly visible: boolean };
  reload(mode?: EnsureMode): Promise<void>;
}

export interface LivePageDeps {
  timers?: RequestTimers;
  now?: () => number;
  /** Loads `ai-vision` for the page's exposed model (US-043); without it a registration is ignored with a warning entry. */
  aiVision?: () => Promise<PageAppLib>;
  /** Workspace trust, read on every model request; without it nothing but reads is allowed. */
  isTrusted?: () => boolean;
  onDispose(page: LivePage): void;
}

export type PageReadResult = ReadResult & { loaded: boolean };

/** Bridge codes a board may hit on purpose while probing: warnings, not errors. */
const WARN_CODES: ReadonlySet<string> = new Set(['not-found', 'wrong-type', 'not-text', 'limit-exceeded', 'io-error']);

export class LivePage implements vscode.Disposable {
  private readonly buffer = new DebugBuffer();
  private readonly channel: PageDebugChannel;
  private readonly appModel: PageApp;
  private readonly now: () => number;
  private disposed = false;
  private buildToken: string | undefined;

  constructor(
    readonly id: string,
    private readonly registration: PageRegistration,
    private readonly deps: LivePageDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.appModel = new PageApp({
      requester: (command, args, timeoutMs) => this.channel.request(command, args, timeoutMs),
      now: this.now,
      isTrusted: deps.isTrusted ?? (() => false),
      lib: deps.aiVision,
      log: (level, text) => this.logApp(level, text),
      page: { id, board: registration.entry.name },
    });
    this.channel = new PageDebugChannel(registration.webview, this.buffer, new DebugRequestTracker(deps.timers ?? REAL_REQUEST_TIMERS), {
      now: this.now,
      onApp: (event, data) => this.appModel.onApp(event, data),
    });
  }

  get entry(): BoardEntry {
    return this.registration.entry;
  }

  get kind(): PageKind {
    return this.registration.kind;
  }

  get file(): vscode.Uri | undefined {
    return this.registration.file;
  }

  get slot(): string | undefined {
    return this.registration.slot;
  }

  /** Read on demand; false when the webview is already disposed (reading `visible` then throws). */
  get visible(): boolean {
    try {
      return this.registration.visibility?.visible ?? true;
    } catch {
      return false;
    }
  }

  /** The page's current document has said hello. */
  get loaded(): boolean {
    return this.channel.loaded;
  }

  /** The `board-load` token of the document last assigned to the webview (`undefined` before the first load or for the error page). */
  get build(): string | undefined {
    return this.buildToken || undefined;
  }

  /** The page's exposed model (`persephone.aiVision.expose`), if the board registered one. */
  get app(): PageApp {
    return this.appModel;
  }

  get closed(): boolean {
    return this.disposed;
  }

  read(options?: ReadOptions): PageReadResult {
    return { ...this.buffer.read(options), loaded: this.loaded };
  }

  /** Sends a command to the page; rejects with a `DebugRequestError` (`timeout`, `page-reloaded`, `page-closed`, ...). */
  request(command: string, args?: unknown, timeoutMs?: number): Promise<unknown> {
    return this.channel.request(command, args, timeoutMs);
  }

  reload(mode?: EnsureMode): Promise<void> {
    return this.registration.reload(mode);
  }

  /** Call immediately before the owner assigns `webview.html`. */
  noteReload(build?: string): void {
    this.buildToken = build;
    this.channel.noteReload();
    this.appModel.clear();
  }

  private logApp(level: DebugLevel, text: string): void {
    if (!this.disposed) {
      this.buffer.push({ time: this.now(), kind: 'app', level, text: clampText(text, MAX_TEXT_CHARS) });
    }
  }

  recordBridgeError(info: BridgeErrorInfo): void {
    if (this.disposed) {
      return;
    }
    this.buffer.push({
      time: this.now(),
      kind: 'bridge',
      level: WARN_CODES.has(info.code) ? 'warn' : 'error',
      text: clampText(`persephone ${info.method}: ${info.code}: ${info.message}`, MAX_TEXT_CHARS),
    });
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.channel.dispose();
    this.appModel.dispose();
    this.deps.onDispose(this);
  }
}
