import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { viewTypeForBoard } from '../board/boardEditorViewType';
import { isEditableMask } from '../board/fileMask';
import type { AutoDefaultLedger } from './autoDefaultLedger';
import {
  addAssociation,
  findForeignWorkbenchAssociation,
  ownedAssociations,
  removeAssociation,
  removeWorkbenchAssociation,
  type AssociationSettingsStore,
  type AssociationTarget,
  type OwnedAssociation,
} from './editorAssociationsSettings';
import { isOpenable } from '../board/boardOpenability';

export const USE_AS_DEFAULT_COMMAND = 'persephoneBoards.useAsDefaultEditor';
export const STOP_USING_COMMAND = 'persephoneBoards.stopUsingAsDefaultEditor';

/** The registry surface the commands need. */
export interface BoardLookup {
  list(): readonly BoardEntry[];
}

/** Every UI step is injectable so tests need no dialogs. */
export interface AssociationPickers {
  pickBoard(candidates: readonly BoardEntry[]): Thenable<BoardEntry | undefined>;
  pickMask(board: BoardEntry, masks: readonly string[]): Thenable<string | undefined>;
  pickTarget(): Thenable<AssociationTarget | undefined>;
  confirmReplace(mask: string, editorId: string): Thenable<boolean>;
  pickRemovals(items: readonly RemovalItem[]): Thenable<readonly RemovalItem[] | undefined>;
  info(message: string): void;
  error(message: string): void;
}

export interface RemovalItem extends OwnedAssociation {
  boardName: string;
  /** An automatic mapping (user `workbench.editorAssociations` only, no board-setting entry). */
  auto?: boolean;
}

export const vscodePickers: AssociationPickers = {
  pickBoard: (candidates) =>
    vscode.window
      .showQuickPick(
        candidates.map((entry) => ({ label: entry.name, description: entry.id, entry })),
        { title: 'Use which board as default editor?' },
      )
      .then((picked) => picked?.entry),
  pickMask: (board, masks) =>
    vscode.window.showQuickPick([...masks], { title: `Use ${board.name} as default editor for which file type?` }),
  pickTarget: () =>
    vscode.window
      .showQuickPick(
        [
          { label: 'User settings (all workspaces)', target: 'user' as const },
          { label: 'This workspace', target: 'workspace' as const },
        ],
        { title: 'Where should the default editor be saved?' },
      )
      .then((picked) => picked?.target),
  confirmReplace: (mask, editorId) =>
    vscode.window
      .showWarningMessage(`"${mask}" already opens with "${editorId}". Replace it?`, { modal: true }, 'Replace')
      .then((choice) => choice === 'Replace'),
  pickRemovals: (items) =>
    vscode.window.showQuickPick(
      items.map((item) => ({
        label: item.mask,
        description: `${item.boardName} (${item.target})`,
        item,
      })),
      { canPickMany: true, title: 'Stop using which boards as default editors?' },
    ).then((picked) => picked?.map((pick) => pick.item)),
  info: (message) => void vscode.window.showInformationMessage(message),
  error: (message) => void vscode.window.showErrorMessage(message),
};

function keyOf(argument: unknown): string | undefined {
  if (typeof argument === 'string') {
    return argument;
  }
  if (argument && typeof argument === 'object' && typeof (argument as { key?: unknown }).key === 'string') {
    return (argument as { key: string }).key;
  }
  return undefined;
}

const editableMasksOf = (entry: BoardEntry): string[] => (entry.manifest?.manifest.fileMasks ?? []).filter(isEditableMask);

const isCandidate = (entry: BoardEntry): boolean =>
  isOpenable(entry) && editableMasksOf(entry).length > 0;

const targetLabel = (target: AssociationTarget): string => (target === 'user' ? 'user settings' : 'workspace settings');

export interface AssociationCommandDeps {
  registry: BoardLookup;
  store: AssociationSettingsStore;
  /** Pins and removals mark their masks `manual`, so the automatic pass never touches them again. */
  ledger: Pick<AutoDefaultLedger, 'set' | 'list'>;
  log: { warn(message: string): void };
  pickers?: AssociationPickers;
}

export async function useAsDefaultEditor(deps: AssociationCommandDeps, argument?: unknown): Promise<void> {
  const { registry, store } = deps;
  const pickers = deps.pickers ?? vscodePickers;
  const key = keyOf(argument);
  let board = key ? registry.list().find((entry) => entry.key === key) : undefined;
  if (!board) {
    const candidates = registry.list().filter(isCandidate);
    if (candidates.length === 0) {
      pickers.info('No board with an editable file mask is available.');
      return;
    }
    board = await pickers.pickBoard(candidates);
    if (!board) {
      return;
    }
  }
  const masks = editableMasksOf(board);
  if (masks.length === 0) {
    pickers.info(
      `${board.name} declares no file mask that can be a default editor (masks with / { } [ ] ! ** and similar characters are not supported).`,
    );
    return;
  }
  const mask = masks.length === 1 ? masks[0] : await pickers.pickMask(board, masks);
  if (!mask) {
    return;
  }
  const target = store.hasWorkspace() ? await pickers.pickTarget() : 'user';
  if (!target) {
    return;
  }
  const foreign = findForeignWorkbenchAssociation(store, mask, target);
  if (foreign && !(await pickers.confirmReplace(mask, foreign))) {
    return;
  }
  const otherTarget: AssociationTarget = target === 'user' ? 'workspace' : 'user';
  const otherMaps = ownedAssociations(store).some((owned) => owned.target === otherTarget && owned.mask.toLowerCase() === mask.toLowerCase());
  try {
    await addAssociation(store, { mask, boardId: board.id, target, viewType: viewTypeForBoard(board) });
    await deps.ledger.set(mask, { by: 'manual' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deps.log.warn(`useAsDefaultEditor failed: ${message}`);
    pickers.error(`Could not set the default editor: ${message}`);
    return;
  }
  const extra = otherMaps ? ` The ${targetLabel(otherTarget)} also map this file type (workspace overrides user).` : '';
  pickers.info(`${board.name} is now the default editor for ${mask} (${targetLabel(target)}). Reopen open files to use it.${extra}`);
}

export async function stopUsingAsDefaultEditor(deps: AssociationCommandDeps, argument?: unknown): Promise<void> {
  const { registry, store } = deps;
  const pickers = deps.pickers ?? vscodePickers;
  const key = keyOf(argument);
  const board = key ? registry.list().find((entry) => entry.key === key) : undefined;
  const nameOf = (id: string): string => registry.list().find((entry) => entry.id === id)?.name ?? id;
  const items: RemovalItem[] = ownedAssociations(store)
    .filter((owned) => !board || owned.boardId === board.id)
    .map((owned) => ({ ...owned, boardName: nameOf(owned.boardId) }));
  const boardMasks = board ? editableMasksOf(board) : [];
  for (const [mask, recorded] of deps.ledger.list()) {
    const wanted = !board || recorded.boardId === board.id || boardMasks.includes(mask);
    if (recorded.by === 'auto' && wanted && !items.some((item) => item.mask.toLowerCase() === mask)) {
      items.push({ mask, boardId: recorded.boardId ?? '', target: 'user', boardName: nameOf(recorded.boardId ?? ''), auto: true });
    }
  }
  if (items.length === 0) {
    pickers.info(board ? `${board.name} is not a default editor for any file type.` : 'No board is set as a default editor.');
    return;
  }
  const picked = await pickers.pickRemovals(items);
  if (!picked || picked.length === 0) {
    return;
  }
  const removed: string[] = [];
  for (const item of picked) {
    try {
      if (item.auto) {
        await removeWorkbenchAssociation(store, { mask: item.mask });
      } else {
        await removeAssociation(store, { mask: item.mask, target: item.target });
      }
      await deps.ledger.set(item.mask, { by: 'manual' });
      removed.push(item.mask);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      deps.log.warn(`stopUsingAsDefaultEditor failed for ${item.mask}: ${message}`);
      pickers.error(`Could not remove ${item.mask}: ${message}`);
    }
  }
  if (removed.length > 0) {
    pickers.info(`Stopped using boards as default editor for ${removed.join(', ')}.`);
  }
}

export function registerAssociationCommands(
  registry: BoardLookup,
  store: AssociationSettingsStore,
  ledger: AssociationCommandDeps['ledger'],
  log: { warn(message: string): void },
): vscode.Disposable[] {
  const deps: AssociationCommandDeps = { registry, store, ledger, log };
  return [
    vscode.commands.registerCommand(USE_AS_DEFAULT_COMMAND, (argument?: unknown) => useAsDefaultEditor(deps, argument)),
    vscode.commands.registerCommand(STOP_USING_COMMAND, (argument?: unknown) => stopUsingAsDefaultEditor(deps, argument)),
  ];
}
