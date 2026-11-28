// One job: the accent badge on a Boards-tree row whose board is a default editor.
// A tree item's description cannot be coloured; a file decoration can (badge + tinted label), so such rows get a
// private-scheme resourceUri and this provider decorates every uri of that scheme.
import * as vscode from 'vscode';

export const BOARD_DECORATION_SCHEME = 'persephone-board';

/** The resourceUri for a default-editor row. Rows that are not a default editor get no resourceUri. */
export function defaultEditorRowUri(boardKey: string): vscode.Uri {
  return vscode.Uri.from({ scheme: BOARD_DECORATION_SCHEME, path: `/${encodeURIComponent(boardKey)}` });
}

export class BoardDecorationProvider implements vscode.FileDecorationProvider {
  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== BOARD_DECORATION_SCHEME) {
      return undefined;
    }
    const decoration = new vscode.FileDecoration('D', 'Default editor', new vscode.ThemeColor('charts.blue'));
    decoration.propagate = false;
    return decoration;
  }
}
