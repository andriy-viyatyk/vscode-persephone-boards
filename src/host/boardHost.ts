import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BoardRegistry } from '../board/boardRegistry';
import type { BoardPanelContext } from './boardLoader';
import { BOARD_VIEW_TYPE, BoardPanel, showBoardNotFound } from './boardPanel';
import type { BoardPanelHooks } from './boardPanelHooks';
import type { PageRegistry } from '../debug/pageRegistry';
import type { LivePanelRegistry } from './livePanelRegistry';

function readState(state: unknown): { boardKey?: string; boardId?: string } {
  if (!state || typeof state !== 'object') {
    return {};
  }
  const { boardKey, boardId } = state as Record<string, unknown>;
  return {
    boardKey: typeof boardKey === 'string' ? boardKey : undefined,
    boardId: typeof boardId === 'string' ? boardId : undefined,
  };
}

/** Opens boards in editor-tab panels: one panel per board, restored after a window reload. */
export class BoardHost implements vscode.Disposable {
  private readonly panels = new Map<string, BoardPanel>();
  private readonly serializer: vscode.Disposable | undefined;
  private readonly context: BoardPanelContext;

  constructor(
    private readonly registry: BoardRegistry,
    extensionUri: vscode.Uri,
    private readonly log: { info(message: string): void; warn(message: string): void },
    hooks?: BoardPanelHooks,
    /** Tests that run beside the live extension must not register a second serializer for the view type. */
    registerSerializer = true,
    livePanels?: LivePanelRegistry,
    pages?: PageRegistry,
  ) {
    this.context = { extensionUri, hooks, livePanels, pages, log };
    this.serializer = registerSerializer
      ? vscode.window.registerWebviewPanelSerializer(BOARD_VIEW_TYPE, {
          deserializeWebviewPanel: (panel, state) => this.restore(panel, state),
        })
      : undefined;
  }

  /** Open (or reveal) a board. Returns undefined when the board cannot be opened. */
  async open(entryOrKey: BoardEntry | string): Promise<BoardPanel | undefined> {
    const entry = typeof entryOrKey === 'string' ? this.registry.get(entryOrKey) : entryOrKey;
    if (!entry) {
      void vscode.window.showErrorMessage(`Board not found: ${String(entryOrKey)}`);
      return undefined;
    }
    if (entry.status !== 'ok' || !entry.hasEntryHtml) {
      const reason = entry.status !== 'ok' ? (entry.error ?? 'invalid manifest') : 'index.html is missing';
      void vscode.window.showErrorMessage(`Cannot open board "${entry.name}": ${reason}`);
      return undefined;
    }
    const existing = this.panels.get(entry.key);
    if (existing) {
      existing.reveal();
      return existing;
    }
    // A user-initiated open of a board that is not open yet: ask again even after a session deny.
    const board = BoardPanel.create(entry, this.context, undefined, 'ask-again');
    this.track(board);
    await board.reload();
    return board;
  }

  async reload(key: string): Promise<boolean> {
    const board = this.panels.get(key);
    if (!board) {
      return false;
    }
    await board.reload();
    return true;
  }

  get(key: string): BoardPanel | undefined {
    return this.panels.get(key);
  }

  /** Open panels. */
  list(): readonly BoardPanel[] {
    return [...this.panels.values()];
  }

  dispose(): void {
    this.serializer?.dispose();
    for (const board of [...this.panels.values()]) {
      board.dispose();
    }
    this.panels.clear();
  }

  private track(board: BoardPanel): void {
    this.panels.set(board.entry.key, board);
    board.onDidDispose(() => {
      if (this.panels.get(board.entry.key) === board) {
        this.panels.delete(board.entry.key);
      }
    });
  }

  private async restore(panel: vscode.WebviewPanel, state: unknown): Promise<void> {
    const { boardKey, boardId } = readState(state);
    if (this.registry.list().length === 0) {
      await this.registry.refresh();
    }
    const entry =
      (boardKey ? this.registry.get(boardKey) : undefined) ??
      (boardId ? this.registry.list().find((candidate) => candidate.id === boardId) : undefined);
    if (!entry || entry.status !== 'ok' || !entry.hasEntryHtml || this.panels.has(entry.key)) {
      this.log.warn(`Restored board panel has no matching board (${boardKey ?? boardId ?? 'no state'}).`);
      showBoardNotFound(panel, state);
      return;
    }
    const board = BoardPanel.adopt(panel, entry, this.context);
    this.track(board);
    await board.reload();
  }
}
