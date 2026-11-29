import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BoardRegistry } from '../board/boardRegistry';
import { TEXT_EDITOR_VIEW_TYPE } from '../board/boardEditorViewType';
import type { EditorAssociations } from '../board/boardResolution';
import type { PageRegistry } from '../debug/pageRegistry';
import type { BoardEditorChoices } from './boardEditorChoices';
import { boardForFile, type PickBoard } from './boardForFile';
import type { BoardPanelContext } from './boardLoader';
import { DefaultEditorFallback, REOPEN_GUARD_MS, showNoBoardPage } from './defaultEditorFallback';
import { showBoardInEditorPanel } from './editorBoardPanel';
import type { BoardPanelHooks } from './boardPanelHooks';
import type { LivePanelRegistry } from './livePanelRegistry';

/** The text editor's view type (content-host boards); the other board editor is `BINARY_EDITOR_VIEW_TYPE`. */
export const EDITOR_VIEW_TYPE = TEXT_EDITOR_VIEW_TYPE;

export type { PickBoard };

export function quickPickBoard(candidates: readonly BoardEntry[], fileName: string): Thenable<BoardEntry | undefined> {
  const items = candidates.map((entry) => ({
    label: entry.name,
    description: entry.manifest?.manifest.editorName,
    detail: `${entry.source}: ${entry.folder.fsPath}`,
    entry,
  }));
  return vscode.window.showQuickPick(items, { title: `Open ${fileName} with which board?` }).then((picked) => picked?.entry);
}

export interface BoardEditorProviderOptions {
  registry: BoardRegistry;
  extensionUri: vscode.Uri;
  log: { info(message: string): void; warn(message: string): void };
  hooks?: BoardPanelHooks;
  choices: BoardEditorChoices;
  /** Mask -> board id; US-010 supplies the real reader. */
  associations?: () => EditorAssociations;
  pickBoard?: PickBoard;
  /** Live panels, so a permission change can reload the affected ones. */
  livePanels?: LivePanelRegistry;
  /** Live pages for the debug channel. */
  pages?: PageRegistry;
  /** Effective `workbench.editorAssociations` (lower-cased mask -> editor id): tells "opened by default" from an explicit Open With. */
  workbenchAssociations?: () => Readonly<Record<string, string>>;
  /** Reopens the file in the text editor and closes this board tab; defaults to the `persephoneBoards.reopenAsText` command. */
  reopenAsText?: (uri: vscode.Uri) => Thenable<unknown>;
  /** A non-modal information message; defaults to `showInformationMessage`. */
  notify?: (message: string) => void;
  now?: () => number;
}

export { REOPEN_GUARD_MS };

/** Hosts one board in one custom text editor tab. Panels are owned by VS Code, not tracked by `BoardHost`. */
export class BoardEditorProvider implements vscode.CustomTextEditorProvider {
  private readonly context: BoardPanelContext;
  private readonly fallback: DefaultEditorFallback;

  constructor(private readonly options: BoardEditorProviderOptions) {
    this.fallback = new DefaultEditorFallback(options);
    this.context = { extensionUri: options.extensionUri, hooks: options.hooks, livePanels: options.livePanels, pages: options.pages, log: options.log };
  }

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    token: vscode.CancellationToken,
  ): Promise<void> {
    let disposed = false;
    panel.onDidDispose(() => {
      disposed = true;
    });
    const fileName = path.posix.basename(document.uri.path);
    const found = await boardForFile(
      {
        registry: this.options.registry,
        choices: this.options.choices,
        associations: this.options.associations,
        pickBoard: this.options.pickBoard ?? quickPickBoard,
      },
      document.uri,
    );
    if (disposed || token.isCancellationRequested) {
      return;
    }
    if (found.kind === 'none') {
      const showNoBoard = () => showNoBoardPage(document.uri, panel, fileName);
      if (!(found.noMatch && this.fallback.tryFallBack(document.uri, panel, showNoBoard))) {
        showNoBoard();
      }
      return;
    }
    await showBoardInEditorPanel({
      context: this.context,
      entry: found.entry,
      panel,
      uri: document.uri,
      document,
      isDisposed: () => disposed,
    });
  }
}
