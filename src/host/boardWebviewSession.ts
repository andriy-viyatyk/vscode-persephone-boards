// One job: the life of one board page inside one webview (tab panel or view): attach, live registration,
// first-load waiting page, build and assign the html, dispose. Title, icon and reveal stay with the owner.
import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import type { BoardEntry } from '../board/boardEntry';
import type { LivePage } from '../debug/livePage';
import type { EnsureMode } from '../permissions/permissionService';
import { waitingPage } from './boardHtml';
import { loadBoardHtml, type BoardPanelContext } from './boardLoader';
import type { BoardHostContext } from './boardPanelHooks';

export interface BoardWebviewSessionOptions {
  webview: vscode.Webview;
  entry: BoardEntry;
  context: BoardPanelContext;
  /** The host context for a page build with the given permission mode. */
  host: (mode: EnsureMode) => BoardHostContext;
  /** What `hooks.attach` receives (default: `{ webview }`). */
  attachTarget?: { readonly webview: vscode.Webview };
  /** The permission mode of the first page build; later builds default to `ask`. */
  initialMode?: EnsureMode;
  /** The panel or view that owns the webview, for the page's `visible` (read on demand). */
  visibility?: { readonly visible: boolean };
}

export class BoardWebviewSession implements vscode.Disposable {
  private readonly webview: vscode.Webview;
  private readonly attached: vscode.Disposable | undefined;
  private readonly registration: vscode.Disposable | undefined;
  private readonly page: LivePage | undefined;
  private readonly disposeEmitter = new vscode.EventEmitter<void>();
  private disposed = false;
  private nextMode: EnsureMode;
  private loadedOnce = false;

  readonly entry: BoardEntry;
  readonly onDidDispose = this.disposeEmitter.event;

  constructor(private readonly options: BoardWebviewSessionOptions) {
    this.webview = options.webview;
    this.entry = options.entry;
    this.nextMode = options.initialMode ?? 'ask';
    const { context, entry } = options;
    const hostContext = options.host(this.nextMode);
    this.page = context.pages?.register({
      entry,
      kind: hostContext.kind,
      file: hostContext.kind === 'editor' ? hostContext.document.uri : undefined,
      slot: hostContext.kind === 'view' ? hostContext.slot : undefined,
      webview: this.webview,
      visibility: options.visibility,
      reload: (mode) => this.reload(mode),
    });
    this.attached = context.hooks?.attach?.(options.attachTarget ?? { webview: this.webview }, entry, hostContext, this.page);
    this.registration = context.livePanels?.register(entry, (mode) => this.reload(mode));
  }

  /** Re-read `index.html` and reassign `webview.html` (reloads the page). */
  async reload(mode?: EnsureMode): Promise<void> {
    if (this.disposed) {
      return;
    }
    const effectiveMode = mode ?? this.nextMode;
    this.nextMode = 'ask';
    const host = this.options.host(effectiveMode);
    if (!this.loadedOnce) {
      // The first load may wait on the trust prompt; persist the restore state meanwhile.
      this.loadedOnce = true;
      this.webview.html = waitingPage(
        { boardKey: this.entry.key, boardId: this.entry.id },
        randomBytes(16).toString('base64'),
      );
    }
    const { html, build } = await loadBoardHtml(this.webview, this.entry, this.options.context, host);
    if (!this.disposed) {
      this.page?.noteReload(build);
      this.webview.html = html;
    }
  }

  /** Kills the page's processes and watchers (through the attach result) and stops live reloads. Idempotent. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.registration?.dispose();
    this.attached?.dispose();
    this.page?.dispose();
    this.disposeEmitter.fire();
    this.disposeEmitter.dispose();
  }
}
