// One job: the commands that put boards into slots and take them out.
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BoardRegistry } from '../board/boardRegistry';
import { boardKeyOf, pickBoardEntry } from '../host/boardPicker';
import type { SlotManager } from './slotViewProvider';
import { SLOTS, planPlacement, removeCommandOf, type SlotArea, type SlotDefinition } from './slotTable';

export const SHOW_IN_SIDEBAR_COMMAND = 'persephoneBoards.showBoardInSidebar';
export const SHOW_IN_PANEL_COMMAND = 'persephoneBoards.showBoardInPanel';
export const REMOVE_FROM_VIEW_COMMAND = 'persephoneBoards.removeBoardFromView';

async function resolveEntry(registry: Pick<BoardRegistry, 'get' | 'list'>, argument: unknown, area: SlotArea): Promise<BoardEntry | undefined> {
  const key = boardKeyOf(argument);
  if (key === undefined) {
    return pickBoardEntry(registry, area === 'sidebar' ? 'Show board in sidebar' : 'Show board in panel');
  }
  const entry = registry.get(key);
  if (!entry) {
    void vscode.window.showErrorMessage(`Board not found: ${key}`);
    return undefined;
  }
  if (entry.status !== 'ok' || !entry.hasEntryHtml) {
    const reason = entry.status !== 'ok' ? (entry.error ?? 'invalid manifest') : 'index.html is missing';
    void vscode.window.showErrorMessage(`Cannot open board "${entry.name}": ${reason}`);
    return undefined;
  }
  return entry;
}

async function showBoard(manager: SlotManager, registry: Pick<BoardRegistry, 'get' | 'list'>, area: SlotArea, argument: unknown): Promise<void> {
  const entry = await resolveEntry(registry, argument, area);
  if (!entry) {
    return;
  }
  const placement = planPlacement(area, manager.assignments(), entry.key);
  let target: SlotDefinition | undefined;
  if (placement.kind === 'already') {
    await manager.reveal(placement.slot);
    return;
  }
  if (placement.kind === 'free') {
    target = placement.slot;
  } else {
    const items = placement.slots.map((slot) => ({
      label: `${slot.label}: ${manager.slot(slot.id).displayName() ?? ''}`,
      slot,
    }));
    target = (await vscode.window.showQuickPick(items, { placeHolder: 'All slots are in use. Replace which board?' }))?.slot;
  }
  if (target) {
    await manager.assign(target, entry);
    await manager.reveal(target);
  }
}

async function removeFromView(manager: SlotManager): Promise<void> {
  const filled = manager.filled();
  if (filled.length === 0) {
    void vscode.window.showInformationMessage('No board is shown in a sidebar or panel view.');
    return;
  }
  if (filled.length === 1) {
    await filled[0].clear();
    return;
  }
  const items = filled.map((slot) => ({ label: `${slot.definition.label}: ${slot.displayName() ?? ''}`, slot }));
  const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Remove which board from its view?' });
  await picked?.slot.clear();
}

export function registerSlotCommands(manager: SlotManager, registry: Pick<BoardRegistry, 'get' | 'list'>): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand(SHOW_IN_SIDEBAR_COMMAND, (argument?: unknown) => showBoard(manager, registry, 'sidebar', argument)),
    vscode.commands.registerCommand(SHOW_IN_PANEL_COMMAND, (argument?: unknown) => showBoard(manager, registry, 'panel', argument)),
    vscode.commands.registerCommand(REMOVE_FROM_VIEW_COMMAND, () => removeFromView(manager)),
    ...SLOTS.map((slot) => vscode.commands.registerCommand(removeCommandOf(slot), () => manager.clear(slot))),
  ];
}
