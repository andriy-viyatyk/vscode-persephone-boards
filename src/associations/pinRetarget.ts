// One job: find pinned masks (Pin Board as Default Editor) whose `workbench.editorAssociations` entry names the other of
// our two board editors than the pinned board's kind needs. Pure: no `vscode` import, no writes.
import type { BoardEntry } from '../board/boardEntry';
import { isBoardEditorViewType, viewTypeForBoard } from '../board/boardEditorViewType';
import { isOpenable } from '../board/boardOpenability';
import type { AssociationTarget, OwnedAssociation } from './editorAssociationsSettings';

export interface PinRetarget {
  mask: string;
  target: AssociationTarget;
  viewType: string;
}

export interface PinRetargetInput {
  entries: readonly BoardEntry[];
  /** `persephoneBoards.editorAssociations` entries of both scopes (what a pin records). */
  owned: readonly OwnedAssociation[];
  /** Each scope's own `workbench.editorAssociations`: lower-cased mask -> editor id. */
  workbench: Readonly<Record<AssociationTarget, Readonly<Record<string, string>>>>;
}

/** A pin to a board that is gone or not openable, and an entry naming another editor, are left alone. */
export function planPinRetargets(input: PinRetargetInput): PinRetarget[] {
  const result: PinRetarget[] = [];
  for (const owned of input.owned) {
    const board = input.entries.find((entry) => entry.id === owned.boardId && isOpenable(entry));
    const mask = owned.mask.toLowerCase();
    const current = input.workbench[owned.target][mask];
    if (!board || !isBoardEditorViewType(current)) {
      continue;
    }
    const wanted = viewTypeForBoard(board);
    if (current !== wanted) {
      result.push({ mask, target: owned.target, viewType: wanted });
    }
  }
  return result;
}
