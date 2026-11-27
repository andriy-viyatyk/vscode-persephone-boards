// One job: the commands that open a board's settings page (tree, palette, per slot view title).
import * as vscode from 'vscode';
import type { BoardRegistry } from '../board/boardRegistry';
import { boardKeyOf, pickBoardEntry } from '../host/boardPicker';
import type { SlotManager } from '../slots/slotViewProvider';
import { SLOTS, type SlotDefinition } from '../slots/slotTable';
import type { SettingsPageController } from './settingsPageController';

export const OPEN_BOARD_SETTINGS_COMMAND = 'persephoneBoards.openBoardSettings';

/** The per-slot command (title menu of the slot's view: it receives no slot argument). */
export function settingsCommandOf(slot: SlotDefinition): string {
  return `persephoneBoards.openSettingsOf${slot.area === 'sidebar' ? 'Sidebar' : 'Panel'}Slot${slot.viewId.slice(-1)}`;
}

type Registry = Pick<BoardRegistry, 'get' | 'list'>;

async function openFromArgument(controller: SettingsPageController, registry: Registry, argument: unknown): Promise<void> {
  const key = boardKeyOf(argument);
  if (key === undefined) {
    // The picker lists only openable boards; broken ones are reached from the tree.
    const picked = await pickBoardEntry(registry, 'Open settings of which board?');
    if (picked) {
      await controller.open(picked);
    }
    return;
  }
  const entry = registry.get(key);
  if (!entry) {
    void vscode.window.showErrorMessage(`Board not found: ${key}`);
    return;
  }
  await controller.open(entry);
}

async function openForSlot(controller: SettingsPageController, registry: Registry, manager: SlotManager, slot: SlotDefinition): Promise<void> {
  const key = manager.assignments()[slot.id];
  const entry = key === undefined ? undefined : registry.get(key);
  if (!entry) {
    void vscode.window.showInformationMessage(`${slot.label} has no board.`);
    return;
  }
  await controller.open(entry);
}

export function registerSettingsPageCommands(controller: SettingsPageController, registry: Registry, manager: SlotManager): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand(OPEN_BOARD_SETTINGS_COMMAND, (argument?: unknown) => openFromArgument(controller, registry, argument)),
    ...SLOTS.map((slot) => vscode.commands.registerCommand(settingsCommandOf(slot), () => openForSlot(controller, registry, manager, slot))),
  ];
}
