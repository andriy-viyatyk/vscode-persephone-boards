// One job: host a `simple` board in a read-only custom editor for a file VS Code cannot open as text (xlsx, exe, ttf, ...).
// The board reads its own file through `persephone.getFilePath()` + `readFile`, so no text document exists here.
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BINARY_EDITOR_VIEW_TYPE, TEXT_EDITOR_VIEW_TYPE } from '../board/boardEditorViewType';
import { errorPage } from './boardHtml';
import { boardForFile, type BoardForFileOptions } from './boardForFile';
import type { BoardPanelContext } from './boardLoader';
import { DefaultEditorFallback, showNoBoardPage, type DefaultEditorFallbackOptions } from './defaultEditorFallback';
import { showBoardInEditorPanel } from './editorBoardPanel';

export interface BinaryBoardDocument extends vscode.CustomDocument {
  readonly uri: vscode.Uri;
}

export interface BinaryBoardEditorProviderOptions extends BoardForFileOptions, Omit<DefaultEditorFallbackOptions, 'log' | 'registry'> {
  context: BoardPanelContext;
}

export class BinaryBoardEditorProvider implements vscode.CustomReadonlyEditorProvider<BinaryBoardDocument> {
  private readonly fallback: DefaultEditorFallback;

  constructor(private readonly options: BinaryBoardEditorProviderOptions) {
    this.fallback = new DefaultEditorFallback({ ...options, log: options.context.log });
  }

  /** No read and no stat: the board reads the file itself. */
  openCustomDocument(uri: vscode.Uri): BinaryBoardDocument {
    return { uri, dispose: () => undefined };
  }

  async resolveCustomEditor(document: BinaryBoardDocument, panel: vscode.WebviewPanel, token: vscode.CancellationToken): Promise<void> {
    let disposed = false;
    panel.onDidDispose(() => {
      disposed = true;
    });
    const fileName = path.posix.basename(document.uri.path);
    const found = await boardForFile(this.options, document.uri);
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
    if (found.entry.manifest?.manifest.editorKind === 'content-host') {
      this.showContentHost(document.uri, panel, found.entry.name);
      return;
    }
    await showBoardInEditorPanel({
      context: this.options.context,
      entry: found.entry,
      panel,
      uri: document.uri,
      isDisposed: () => disposed,
    });
  }

  private showContentHost(uri: vscode.Uri, panel: vscode.WebviewPanel, boardName: string): void {
    panel.webview.options = { enableCommandUris: ['vscode.openWith'] };
    const args = encodeURIComponent(JSON.stringify([uri.toString(), TEXT_EDITOR_VIEW_TYPE]));
    panel.webview.html = errorPage(
      'This board needs a text document',
      `${boardName} edits the text of a document, so it cannot run in the ${BINARY_EDITOR_VIEW_TYPE} editor. Open the file with Persephone Board instead.`,
      [{ label: 'Open with Persephone Board', href: `command:vscode.openWith?${args}` }],
    );
  }
}
