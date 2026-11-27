import * as vscode from 'vscode';
import type { BoardRegistry } from '../board/boardRegistry';
import type { BoardHost } from './boardHost';

export const OPEN_BOARD_COMMAND = 'persephoneBoards.openBoard';

function keyOf(argument: unknown): string | undefined {
  if (typeof argument === 'string') {
    return argument;
  }
  if (argument && typeof argument === 'object' && typeof (argument as { key?: unknown }).key === 'string') {
    return (argument as { key: string }).key;
  }
  return undefined;
}

/** `persephoneBoards.openBoard`: argument is a key string or an object with `key`; none shows a quick pick. */
export function registerOpenBoardCommand(host: BoardHost, registry: BoardRegistry): vscode.Disposable {
  return vscode.commands.registerCommand(OPEN_BOARD_COMMAND, async (argument?: unknown) => {
    let key = keyOf(argument);
    if (!key) {
      const items = registry
        .list()
        .filter((entry) => entry.status === 'ok' && entry.hasEntryHtml)
        .map((entry) => ({ label: entry.name, description: entry.folder.fsPath, key: entry.key }));
      if (items.length === 0) {
        void vscode.window.showInformationMessage('No boards available. See the Persephone Boards view for how to add one.');
        return;
      }
      key = (await vscode.window.showQuickPick(items, { placeHolder: 'Open board' }))?.key;
    }
    if (key) {
      await host.open(key);
    }
  });
}
