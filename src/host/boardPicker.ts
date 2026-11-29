import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BoardRegistry } from '../board/boardRegistry';
import { isOpenable } from '../board/boardOpenability';
import { GROUP_LABELS, SECTION_LABELS, sectionOf, type BoardTreeSectionKind } from '../views/boardTreeModel';

type BoardPickItem = vscode.QuickPickItem & { entry?: BoardEntry };

/** Quick-pick rows: Boards first, then Editors (as in the Boards view), each under a separator; registry order inside. */
export function boardPickItems(entries: readonly BoardEntry[]): BoardPickItem[] {
  const openable = entries.filter((entry) => isOpenable(entry));
  const items: BoardPickItem[] = [];
  for (const section of ['boards', 'editors'] as BoardTreeSectionKind[]) {
    const inSection = openable.filter((entry) => sectionOf(entry) === section);
    if (inSection.length === 0) {
      continue;
    }
    items.push({ label: SECTION_LABELS[section], kind: vscode.QuickPickItemKind.Separator });
    for (const entry of inSection) {
      const manifest = entry.manifest?.manifest;
      const masks = section === 'editors' ? manifest?.fileMasks.join(', ') : undefined;
      items.push({
        label: entry.name,
        description: [GROUP_LABELS[entry.source], masks].filter(Boolean).join(' · '),
        detail: manifest?.description?.trim() || undefined,
        entry,
      });
    }
  }
  return items;
}

/** The openable boards (valid, compatible, with an index.html) as a quick pick; undefined when cancelled or none exist. */
export async function pickBoardEntry(registry: Pick<BoardRegistry, 'list'>, placeHolder: string): Promise<BoardEntry | undefined> {
  const items = boardPickItems(registry.list());
  if (items.length === 0) {
    void vscode.window.showInformationMessage('No boards available. See the Persephone Boards view for how to add one.');
    return undefined;
  }
  return (await vscode.window.showQuickPick(items, { placeHolder, matchOnDescription: true, matchOnDetail: true }))?.entry;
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
