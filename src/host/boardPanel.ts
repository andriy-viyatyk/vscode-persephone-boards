import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { randomBytes } from 'node:crypto';
import { errorPage, waitingPage } from './boardHtml';
import { RETAIN_CONTEXT_WHEN_HIDDEN, boardIconFor, boardWebviewOptions, loadBoardHtml, type BoardPanelContext } from './boardLoader';
import type { EnsureMode } from '../permissions/permissionService';
import type { BoardHostContext } from './boardPanelHooks';

export const BOARD_VIEW_TYPE = 'persephoneBoards.board';

/** Wraps one WebviewPanel for one board entry: title, icon, reload, hook attachment. */
export class BoardPanel implements vscode.Disposable {
  private readonly attached: vscode.Disposable | undefined;
  private readonly disposeEmitter = new vscode.EventEmitter<void>();
  private disposed = false;
  /** The permission mode of the next page build; later builds default to `ask`. */
  private nextMode: EnsureMode;
  private loadedOnce = false;

  readonly onDidDispose = this.disposeEmitter.event;

  constructor(
    readonly panel: vscode.WebviewPanel,
    readonly entry: BoardEntry,
    private readonly context: BoardPanelContext,
    initialMode: EnsureMode = 'ask',
  ) {
    this.nextMode = initialMode;
    panel.title = entry.name;
    panel.iconPath = boardIconFor(entry, context.extensionUri);
    this.attached = context.hooks?.attach?.(panel, entry, { kind: 'tab' });
    const registration = context.livePanels?.register(entry, (mode) => this.reload(mode));
    panel.onDidDispose(() => {
      registration?.dispose();
      this.dispose();
    });
  }

  /** Create a new panel (not yet loaded; call `reload()`). */
  static create(
    entry: BoardEntry,
    context: BoardPanelContext,
    column?: vscode.ViewColumn,
    mode: EnsureMode = 'ask',
  ): BoardPanel {
    const panel = vscode.window.createWebviewPanel(BOARD_VIEW_TYPE, entry.name, column ?? vscode.ViewColumn.Active, {
      ...boardWebviewOptions(entry, context.extensionUri),
      retainContextWhenHidden: RETAIN_CONTEXT_WHEN_HIDDEN,
    });
    return new BoardPanel(panel, entry, context, mode);
  }

  /** Adopt a panel VS Code restored after a window reload. */
  static adopt(panel: vscode.WebviewPanel, entry: BoardEntry, context: BoardPanelContext): BoardPanel {
    panel.webview.options = boardWebviewOptions(entry, context.extensionUri);
    return new BoardPanel(panel, entry, context, 'toast');
  }

  /** Re-read `index.html` and reassign `webview.html` (reloads the page). */
  async reload(mode?: EnsureMode): Promise<void> {
    const effectiveMode = mode ?? this.nextMode;
    this.nextMode = 'ask';
    const host: BoardHostContext = { kind: 'tab', mode: effectiveMode };
    if (!this.loadedOnce) {
      // The first load may wait on the trust prompt; persist the restore state meanwhile.
      this.loadedOnce = true;
      this.panel.webview.html = waitingPage(
        { boardKey: this.entry.key, boardId: this.entry.id },
        randomBytes(16).toString('base64'),
      );
    }
    const { html } = await loadBoardHtml(this.panel.webview, this.entry, this.context, host);
    if (!this.disposed) {
      this.panel.webview.html = html;
    }
  }

  reveal(): void {
    this.panel.reveal(undefined, false);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.attached?.dispose();
    this.disposeEmitter.fire();
    this.disposeEmitter.dispose();
    this.panel.dispose();
  }
}

/** Not-found page for a restored panel whose board vanished. */
export function showBoardNotFound(panel: vscode.WebviewPanel, state: unknown): void {
  const name =
    state && typeof state === 'object' && typeof (state as { boardId?: unknown }).boardId === 'string'
      ? (state as { boardId: string }).boardId
      : 'this board';
  panel.webview.html = errorPage('Board not found', `${name} is no longer available. It may have been moved or deleted.`);
}
