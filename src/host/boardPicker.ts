import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BoardRegistry } from '../board/boardRegistry';
import { isOpenable } from '../board/boardOpenability';

/** The openable boards (valid, compatible, with an index.html) as a quick pick; undefined when cancelled or none exist. */
export async function pickBoardEntry(registry: Pick<BoardRegistry, 'list'>, placeHolder: string): Promise<BoardEntry | undefined> {
  const items = registry
    .list()
    .filter((entry) => isOpenable(entry))
    .map((entry) => ({ label: entry.name, description: entry.folder.fsPath, entry }));
  if (items.length === 0) {
    void vscode.window.showInformationMessage('No boards available. See the Persephone Boards view for how to add one.');
    return undefined;
  }
  return (await vscode.window.showQuickPick(items, { placeHolder }))?.entry;
}

/** A board key string, or an object with a string `key` (a tree node); else undefined. */
export function boardKeyOf(argument: unknown): string | undefined {
  if (typeof argument === 'string') {
    return argument;
  }
  if (argument && typeof argument === 'object' && typeof (argument as { key?: unknown }).key === 'string') {
    return (argument as { key: string }).key;
  }
  return undefined;
}
