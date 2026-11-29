import * as vscode from 'vscode';
import type { BoardRegistry } from '../board/boardRegistry';
import type { BoardHost } from './boardHost';
import { boardKeyOf, pickBoardEntry } from './boardPicker';

export const OPEN_BOARD_COMMAND = 'persephoneBoards.openBoard';
/** The search button in the Boards view title: the same pick, worded as a search. */
export const SEARCH_BOARDS_COMMAND = 'persephoneBoards.searchBoards';

/** `persephoneBoards.openBoard`: argument is a key string or an object with `key`; none shows a quick pick. Also `searchBoards`. */
export function registerOpenBoardCommand(host: BoardHost, registry: BoardRegistry): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.commands.registerCommand(OPEN_BOARD_COMMAND, async (argument?: unknown) => {
      const key = boardKeyOf(argument) ?? (await pickBoardEntry(registry, 'Open board'))?.key;
      if (key) {
        await host.open(key);
      }
    }),
    vscode.commands.registerCommand(SEARCH_BOARDS_COMMAND, async () => {
      const key = (await pickBoardEntry(registry, 'Search boards by name, description or file mask'))?.key;
      if (key) {
        await host.open(key);
      }
    }),
  );
}
