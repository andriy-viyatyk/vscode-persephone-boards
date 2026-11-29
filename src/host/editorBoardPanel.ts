// One job: put one board into one custom-editor panel for one file: webview options, page registration, bridge hooks,
// live-panel registration, dispose wiring and the first load. Shared by the text and the binary board editors.
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { EnsureMode } from '../permissions/permissionService';
import { boardWebviewOptions, loadBoardHtml, type BoardPanelContext } from './boardLoader';
import { fromPanel } from './pageVisibilitySource';

export interface EditorBoardPanelRequest {
  context: BoardPanelContext;
  entry: BoardEntry;
  panel: vscode.WebviewPanel;
  uri: vscode.Uri;
  /** The text document, for the text editor only. */
  document?: vscode.TextDocument;
  isDisposed(): boolean;
}

export async function showBoardInEditorPanel(request: EditorBoardPanelRequest): Promise<void> {
  const { context, entry, panel, uri, document } = request;
  panel.webview.options = boardWebviewOptions(entry, context.extensionUri);
  const visibility = fromPanel(panel);
  const hostOf = (mode?: EnsureMode) => ({ kind: 'editor' as const, uri, ...(document ? { document } : {}), ...(mode ? { mode } : {}) });
  const page = context.pages?.register({
    entry,
    kind: 'editor',
    file: uri,
    webview: panel.webview,
    visibility,
    reload: (mode) => loadInto(mode ?? 'ask'),
  });
  const attached = context.hooks?.attach?.({ webview: panel.webview, visibility }, entry, hostOf(), page);
  const loadInto = async (mode: EnsureMode): Promise<void> => {
    const { html, build } = await loadBoardHtml(panel.webview, entry, context, hostOf(mode));
    if (!request.isDisposed()) {
      page?.noteReload(build);
      panel.webview.html = html;
    }
  };
  const registration = context.livePanels?.register(entry, loadInto);
  panel.onDidDispose(() => {
    registration?.dispose();
    attached?.dispose();
    page?.dispose();
  });
  // A restored editor resolves like a user open; while the window is unfocused it must not raise a modal.
  await loadInto(vscode.window.state.focused ? 'ask' : 'toast');
}
