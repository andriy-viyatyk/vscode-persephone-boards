import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { buildBoardDocument, errorPage, escapeHtml } from './boardHtml';
import type { BoardPanelHooks } from './boardPanelHooks';

export const BOARD_VIEW_TYPE = 'persephoneBoards.board';
/** Boards are mini-apps with in-memory DOM state; a hidden panel keeps it (US-005 decision). */
const RETAIN_CONTEXT_WHEN_HIDDEN = true;
const decoder = new TextDecoder('utf-8');

export interface BoardPanelContext {
  extensionUri: vscode.Uri;
  hooks?: BoardPanelHooks;
  log: { warn(message: string): void };
}

export function boardWebviewOptions(entry: BoardEntry, extensionUri: vscode.Uri): vscode.WebviewOptions {
  return {
    enableScripts: true,
    localResourceRoots: [entry.folder, vscode.Uri.joinPath(extensionUri, 'dist', 'webview')],
  };
}

/** Wraps one WebviewPanel for one board entry: HTML loading, title, icon, reload, hook attachment. */
export class BoardPanel implements vscode.Disposable {
  private readonly attached: vscode.Disposable | undefined;
  private readonly disposeEmitter = new vscode.EventEmitter<void>();
  private disposed = false;

  readonly onDidDispose = this.disposeEmitter.event;

  constructor(
    readonly panel: vscode.WebviewPanel,
    readonly entry: BoardEntry,
    private readonly context: BoardPanelContext,
  ) {
    panel.title = entry.name;
    panel.iconPath = this.iconFor(entry);
    this.attached = context.hooks?.attach?.(panel, entry);
    panel.onDidDispose(() => this.dispose());
  }

  /** Create a new panel (not yet loaded; call `reload()`). */
  static create(entry: BoardEntry, context: BoardPanelContext, column?: vscode.ViewColumn): BoardPanel {
    const panel = vscode.window.createWebviewPanel(BOARD_VIEW_TYPE, entry.name, column ?? vscode.ViewColumn.Active, {
      ...boardWebviewOptions(entry, context.extensionUri),
      retainContextWhenHidden: RETAIN_CONTEXT_WHEN_HIDDEN,
    });
    return new BoardPanel(panel, entry, context);
  }

  /** Adopt a panel VS Code restored after a window reload. */
  static adopt(panel: vscode.WebviewPanel, entry: BoardEntry, context: BoardPanelContext): BoardPanel {
    panel.webview.options = boardWebviewOptions(entry, context.extensionUri);
    return new BoardPanel(panel, entry, context);
  }

  /** Re-read `index.html` and reassign `webview.html` (reloads the page). */
  async reload(): Promise<void> {
    const indexUri = vscode.Uri.joinPath(this.entry.folder, 'index.html');
    let text: string;
    try {
      text = decoder.decode(await vscode.workspace.fs.readFile(indexUri));
    } catch (error) {
      this.context.log.warn(`Cannot read ${indexUri.fsPath}: ${error instanceof Error ? error.message : String(error)}`);
      if (!this.disposed) {
        this.panel.webview.html = errorPage('Cannot load board', `index.html could not be read for "${this.entry.name}".`);
      }
      return;
    }
    if (this.disposed) {
      return;
    }
    const webview = this.panel.webview;
    const bootstrap = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview', 'bootstrap.js');
    webview.html = buildBoardDocument({
      html: text,
      cspSource: webview.cspSource,
      baseHref: webview.asWebviewUri(this.entry.folder).toString(),
      bootstrapSrc: webview.asWebviewUri(bootstrap).toString(),
      extra: [
        `<meta name="board-key" content="${escapeHtml(this.entry.key)}">`,
        `<meta name="board-id" content="${escapeHtml(this.entry.id)}">`,
        ...(this.context.hooks?.headFragments?.(this.entry) ?? []),
      ],
    });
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

  private iconFor(entry: BoardEntry): vscode.Uri {
    const icon = entry.iconUri;
    if (icon && /\.(svg|png)$/i.test(icon.path)) {
      return icon;
    }
    return vscode.Uri.joinPath(this.context.extensionUri, 'media', 'board.svg');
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
