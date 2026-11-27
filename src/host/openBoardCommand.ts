import * as vscode from 'vscode';
import type { BoardRegistry } from '../board/boardRegistry';
import type { BoardHost } from './boardHost';
import { boardKeyOf, pickBoardEntry } from './boardPicker';

export const OPEN_BOARD_COMMAND = 'persephoneBoards.openBoard';

/** `persephoneBoards.openBoard`: argument is a key string or an object with `key`; none shows a quick pick. */
export function registerOpenBoardCommand(host: BoardHost, registry: BoardRegistry): vscode.Disposable {
  return vscode.commands.registerCommand(OPEN_BOARD_COMMAND, async (argument?: unknown) => {
    const key = boardKeyOf(argument) ?? (await pickBoardEntry(registry, 'Open board'))?.key;
    if (key) {
      await host.open(key);
    }
  });
}
