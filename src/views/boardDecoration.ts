// One job: the decoration of a Boards-tree row: a "D" badge for a default editor, a blue colour while the board is busy.
// Such rows get a private-scheme resourceUri and this provider decorates every uri of that scheme. VS Code applies a decoration
// colour to the badge AND the label, so the colour is set only while busy (a busy default editor gets a blue "D" and label).
import * as vscode from 'vscode';
import type { BoardBusyState } from '../host/boardBusyState';

export const BOARD_DECORATION_SCHEME = 'persephone-board';
const BUSY_COLOR = 'charts.blue';

/** The resourceUri of a row that is busy or a default editor (the default flag travels in the query). Other rows get none. */
export function boardRowUri(boardKey: string, defaultEditor = false): vscode.Uri {
  return vscode.Uri.from({ scheme: BOARD_DECORATION_SCHEME, path: `/${encodeURIComponent(boardKey)}`, query: defaultEditor ? 'default=1' : '' });
}

function keyOf(uri: vscode.Uri): string {
  try {
    return decodeURIComponent(uri.path.replace(/^\//, ''));
  } catch {
    return '';
  }
}

export class BoardDecorationProvider implements vscode.FileDecorationProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<vscode.Uri[]>();
  private readonly subscription: { dispose(): void } | undefined;

  readonly onDidChangeFileDecorations = this.emitter.event;

  constructor(private readonly busy?: Pick<BoardBusyState, 'isBusy' | 'onDidChange'>) {
    this.subscription = busy?.onDidChange((keys) => this.emitter.fire(keys.flatMap((key) => [boardRowUri(key, false), boardRowUri(key, true)])));
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== BOARD_DECORATION_SCHEME) {
      return undefined;
    }
    const isDefault = uri.query === 'default=1';
    const isBusy = this.busy?.isBusy(keyOf(uri)) === true;
    if (!isDefault && !isBusy) {
      return undefined;
    }
    const tooltip = isDefault && isBusy ? 'Default editor, busy' : isBusy ? 'Busy' : 'Default editor';
    const decoration = new vscode.FileDecoration(isDefault ? 'D' : undefined, tooltip, isBusy ? new vscode.ThemeColor(BUSY_COLOR) : undefined);
    decoration.propagate = false;
    return decoration;
  }

  dispose(): void {
    this.subscription?.dispose();
    this.emitter.dispose();
  }
}
