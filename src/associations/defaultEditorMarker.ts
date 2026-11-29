// One job: which masks each board is the default editor for, from the board pin setting, the effective
// `workbench.editorAssociations` and the boards' priorities. Pure: no `vscode` import.
import type { BoardEntry } from '../board/boardEntry';
import { isOpenable } from '../board/boardOpenability';
import { isEditableMask } from '../board/fileMask';
import { isBoardEditorViewType } from '../board/boardEditorViewType';

export interface MarkerInput {
  entries: readonly BoardEntry[];
  /** `persephoneBoards.editorAssociations` merged: mask -> board id (manual pins). */
  boardMap: Readonly<Record<string, string>>;
  /** Effective `workbench.editorAssociations`: lower-cased mask -> editor id, workspace over user. */
  workbench: Readonly<Record<string, string>>;
}

const editableMasksOf = (entry: BoardEntry): string[] =>
  (entry.manifest?.manifest.fileMasks ?? []).filter(isEditableMask).map((mask) => mask.toLowerCase());

/**
 * A board is the default for a mask when (a) the pin maps the mask to it and the workbench entry names our editor, or
 * (b) the workbench entry names our editor, the board lists the mask and it is the unique `editorPriority` winner
 * among openable boards (a tie: no marker; a pin to another openable board: only that board).
 */
export function defaultMasksByBoard(input: MarkerInput): Map<string, string[]> {
  const result = new Map<string, string[]>();
  const add = (boardId: string, mask: string): void => {
    const masks = result.get(boardId) ?? [];
    if (!masks.includes(mask)) {
      masks.push(mask);
    }
    result.set(boardId, masks);
  };
  const openable = input.entries.filter(isOpenable);
  const ours = (mask: string): boolean => isBoardEditorViewType(input.workbench[mask]);
  const pinned = new Map<string, string>();
  for (const [mask, boardId] of Object.entries(input.boardMap)) {
    pinned.set(mask.toLowerCase(), boardId);
    if (ours(mask.toLowerCase())) {
      add(boardId, mask.toLowerCase());
    }
  }
  const masks = new Set(openable.flatMap(editableMasksOf));
  for (const mask of masks) {
    const pin = pinned.get(mask);
    if (!ours(mask) || (pin !== undefined && openable.some((entry) => entry.id === pin))) {
      continue;
    }
    const listing = openable.filter((entry) => editableMasksOf(entry).includes(mask));
    const priority = (entry: BoardEntry): number => entry.manifest?.manifest.editorPriority ?? 0;
    const top = Math.max(...listing.map(priority));
    const winners = listing.filter((entry) => priority(entry) === top);
    if (winners.length === 1) {
      add(winners[0].id, mask);
    }
  }
  return result;
}
