// One job: one live board page as the host sees it: identity, visibility, load state, its debug buffer and a
// handle to ask the page something. Built by `PageRegistry`; owners call `noteReload` / `dispose`.
import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BridgeErrorInfo } from '../bridge/boardBridge';
import type { EnsureMode } from '../permissions/permissionService';
import { DebugBuffer, type ReadOptions, type ReadResult } from './debugBuffer';
import { MAX_TEXT_CHARS, clampText } from './debugProtocol';
import { DebugRequestTracker, REAL_REQUEST_TIMERS, type RequestTimers } from './debugRequests';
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
  onDispose(page: LivePage): void;
}

export type PageReadResult = ReadResult & { loaded: boolean };

/** Bridge codes a board may hit on purpose while probing: warnings, not errors. */
const WARN_CODES: ReadonlySet<string> = new Set(['not-found', 'wrong-type', 'not-text', 'limit-exceeded', 'io-error']);

export class LivePage implements vscode.Disposable {
  private readonly buffer = new DebugBuffer();
  private readonly channel: PageDebugChannel;
  private readonly now: () => number;
  private disposed = false;
  private buildToken: string | undefined;

  constructor(
    readonly id: string,
    private readonly registration: PageRegistration,
    private readonly deps: LivePageDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.channel = new PageDebugChannel(registration.webview, this.buffer, new DebugRequestTracker(deps.timers ?? REAL_REQUEST_TIMERS), {
      now: this.now,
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
  }

  recordBridgeError(info: BridgeErrorInfo): void {
    if (this.disposed) {
      return;
    }
    this.buffer.push({
      time: this.now(),
      kind: 'bridge',
      level: WARN_CODES.has(info.code) ? 'warn' : 'error',
      text: clampText(`boardApi ${info.method}: ${info.code}: ${info.message}`, MAX_TEXT_CHARS),
    });
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.channel.dispose();
    this.deps.onDispose(this);
  }
}
