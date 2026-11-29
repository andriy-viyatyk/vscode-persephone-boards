// One job: decide, from the board list, the effective `workbench.editorAssociations` and the ledger, which masks to map
// to the board editor and which earlier automatic mappings to clean up. Pure apart from the injected `exists`:
// no `vscode` import, no writes (see US-061 Q2 for the rules).
import * as path from 'node:path';
import type { BoardEntry, BoardSourceKind } from '../board/boardEntry';
import { isOpenable } from '../board/boardOpenability';
import { isEditableMask } from '../board/fileMask';
import { isBoardEditorViewType, viewTypeForMask } from '../board/boardEditorViewType';
import type { LedgerEntry, LedgerSnapshot } from './autoDefaultLedger';

export interface PlanInput {
  entries: readonly BoardEntry[];
  /** Effective `workbench.editorAssociations`: lower-cased mask -> editor id, workspace over user. */
  workbench: Readonly<Record<string, string>>;
  ledger: LedgerSnapshot;
  trusted: boolean;
  /** The current workspace (folder or `.code-workspace` URI string); undefined without one. */
  workspaceKey: string | undefined;
  /** Does this path exist on disk. An unreachable or throwing check must answer false. */
  exists(fsPath: string): Promise<boolean>;
  enabled: boolean;
}

export interface ApplyItem {
  mask: string;
  /** The board editor that hosts the mask's board kind. */
  viewType: string;
  boardId: string;
  source: BoardSourceKind;
  workspace?: string;
  folder: string;
}

export interface AutoDefaultPlan {
  /** Write `mask -> board editor` (user workbench setting) and record `auto`. */
  apply: ApplyItem[];
  /** Automatic mappings written for the other board editor: point the user setting at the right one, ledger unchanged. */
  retarget: { mask: string; viewType: string }[];
  /** Ledger writes without a settings write. */
  record: { mask: string; entry: LedgerEntry }[];
  /** Masks whose automatic entry goes: remove the workbench entry when it is still ours, drop the ledger key. */
  cleanup: string[];
  log: string[];
}

/** Masks that would take over every file; only the manual command may set them. */
export function isAllFilesMask(mask: string): boolean {
  return mask === '*' || mask === '*.*';
}

const editableMasksOf = (entry: BoardEntry): string[] =>
  (entry.manifest?.manifest.fileMasks ?? []).filter(isEditableMask).map((mask) => mask.toLowerCase());

function causeOf(entry: BoardEntry, workspaceKey: string | undefined): Omit<ApplyItem, 'mask' | 'viewType'> {
  return {
    boardId: entry.id,
    source: entry.source,
    ...(entry.source === 'workspace' && workspaceKey !== undefined ? { workspace: workspaceKey } : {}),
    folder: entry.folder.fsPath,
  };
}

export async function planAutoDefaults(input: PlanInput): Promise<AutoDefaultPlan> {
  const plan: AutoDefaultPlan = { apply: [], retarget: [], record: [], cleanup: [], log: [] };
  if (!input.enabled) {
    return plan;
  }
  const openable = input.entries.filter(isOpenable);
  const planned = new Set<string>();
  const logged = new Set<string>();

  for (const entry of openable) {
    for (const mask of editableMasksOf(entry)) {
      if (isAllFilesMask(mask)) {
        if (!logged.has(mask)) {
          logged.add(mask);
          plan.log.push(`"${mask}" of ${entry.name} is not applied as a default editor automatically (it would take over every file).`);
        }
        continue;
      }
      if (input.ledger.has(mask) || planned.has(mask)) {
        continue;
      }
      // An untrusted repository must not write the user's global settings.
      if (entry.source === 'workspace' && !input.trusted) {
        continue;
      }
      const current = input.workbench[mask];
      if (current !== undefined && !isBoardEditorViewType(current)) {
        continue;
      }
      if (current !== undefined) {
        planned.add(mask);
        plan.record.push({ mask, entry: { by: 'manual' } });
        continue;
      }
      planned.add(mask);
      plan.apply.push({ mask, viewType: viewTypeForMask(openable, mask), ...causeOf(entry, input.workspaceKey) });
    }
  }

  // Mappings an earlier build wrote for the other editor (all went to the text editor): follow the winner's kind.
  for (const [mask, recorded] of input.ledger) {
    const current = input.workbench[mask];
    if (recorded.by !== 'auto' || !isBoardEditorViewType(current)) {
      continue;
    }
    const listing = openable.filter((entry) => editableMasksOf(entry).includes(mask));
    const wanted = viewTypeForMask(listing, mask);
    if (listing.length > 0 && current !== wanted) {
      plan.retarget.push({ mask, viewType: wanted });
    }
  }

  // A half-saved manifest must not flap an entry: no cleanup while any board is invalid.
  if (input.entries.some((entry) => entry.status === 'invalid')) {
    return plan;
  }
  for (const [mask, recorded] of input.ledger) {
    if (recorded.by !== 'auto') {
      continue;
    }
    const listing = openable.filter((entry) => editableMasksOf(entry).includes(mask));
    if (listing.length > 0) {
      if (!listing.some((entry) => entry.id === recorded.boardId)) {
        plan.record.push({ mask, entry: { by: 'auto', ...causeOf(listing[0], input.workspaceKey) } });
      }
      continue;
    }
    if (await isGoneForGood(mask, recorded, input)) {
      plan.cleanup.push(mask);
    }
  }
  return plan;
}

async function isGoneForGood(mask: string, recorded: LedgerEntry, input: PlanInput): Promise<boolean> {
  const present = input.entries.find((entry) => entry.id === recorded.boardId && entry.status === 'ok');
  if (present) {
    // Present and still listing the mask (but not openable): keep.
    return !(present.manifest?.manifest.fileMasks ?? []).some((candidate) => candidate.toLowerCase() === mask);
  }
  if (recorded.folder === undefined || recorded.source === undefined) {
    return false;
  }
  if (recorded.source === 'workspace') {
    if (input.workspaceKey === undefined || recorded.workspace !== input.workspaceKey) {
      return false;
    }
    return !(await input.exists(recorded.folder));
  }
  // folders / global: the board folder is gone while its container is still there (an unmounted drive keeps the entry).
  return !(await input.exists(recorded.folder)) && (await input.exists(path.dirname(recorded.folder)));
}
