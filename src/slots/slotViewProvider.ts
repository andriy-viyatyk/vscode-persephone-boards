// One job: create the five slots, register their view providers, and expose the slot manager the commands use.
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { RETAIN_CONTEXT_WHEN_HIDDEN, type BoardPanelContext } from '../host/boardLoader';
import { BoardSlot, type SlotRegistry } from './boardSlot';
import { SlotChoices } from './slotChoices';
import { SlotContext, type ContextKeySetter } from './slotContext';
import { SLOTS, type SlotAssignments, type SlotDefinition, type SlotId } from './slotTable';

export interface RegisterSlotViewsOptions {
  registry: SlotRegistry & { onDidChange: vscode.Event<void> };
  context: BoardPanelContext;
  workspaceState: Pick<vscode.Memento, 'get' | 'update'>;
  /** Tests that run beside the live extension must not register a second provider for the same view id. */
  registerProviders?: boolean;
  /** Test seam (default: the `setContext` command). */
  setContextKey?: ContextKeySetter;
  isFocused?: () => boolean;
  executeCommand?: (command: string) => Thenable<unknown>;
}

/** What the commands need from the five slots. */
export class SlotManager implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    readonly slots: readonly BoardSlot[],
    private readonly contextKeys: SlotContext,
    registrations: readonly vscode.Disposable[],
    registryChanged: vscode.Event<void>,
  ) {
    this.disposables.push(...registrations, ...slots, registryChanged(() => slots.forEach((slot) => slot.onRegistryChanged())));
  }

  /** Slot id -> board key for the filled slots. */
  assignments(): SlotAssignments {
    const result: Partial<Record<SlotId, string>> = {};
    for (const slot of this.slots) {
      if (slot.boardKey !== undefined) {
        result[slot.definition.id] = slot.boardKey;
      }
    }
    return result;
  }

  filled(): readonly BoardSlot[] {
    return this.slots.filter((slot) => slot.filled);
  }

  slot(id: SlotId): BoardSlot {
    const found = this.slots.find((candidate) => candidate.definition.id === id);
    if (!found) {
      throw new Error(`Unknown slot ${id}`);
    }
    return found;
  }

  assign(definition: SlotDefinition, entry: BoardEntry): Promise<void> {
    return this.slot(definition.id).assign(entry);
  }

  clear(definition: SlotDefinition): Promise<void> {
    return this.slot(definition.id).clear();
  }

  reveal(definition: SlotDefinition): Promise<void> {
    return this.slot(definition.id).reveal();
  }

  /** Applies every slot's stored choice to its context key (keys do not depend on the registry). */
  syncContextKeys(): Promise<void> {
    return this.contextKeys.sync(new Set(this.filled().map((slot) => slot.definition.id)));
  }

  dispose(): void {
    for (const disposable of this.disposables.splice(0)) {
      disposable.dispose();
    }
  }
}

/** Creates the slots from the stored choices, registers their providers and syncs the context keys. */
export async function registerSlotViews(options: RegisterSlotViewsOptions): Promise<SlotManager> {
  const choices = new SlotChoices(options.workspaceState);
  const contextKeys = new SlotContext(
    options.setContextKey ?? ((key, value) => vscode.commands.executeCommand('setContext', key, value)),
  );
  const slots = SLOTS.map(
    (definition) =>
      new BoardSlot(definition, {
        registry: options.registry,
        choices,
        contextKeys,
        context: options.context,
        isFocused: options.isFocused,
        executeCommand: options.executeCommand,
      }),
  );
  const registrations =
    options.registerProviders === false
      ? []
      : slots.map((slot) =>
          vscode.window.registerWebviewViewProvider(slot.definition.viewId, slot, {
            webviewOptions: { retainContextWhenHidden: RETAIN_CONTEXT_WHEN_HIDDEN },
          }),
        );
  const manager = new SlotManager(slots, contextKeys, registrations, options.registry.onDidChange);
  await manager.syncContextKeys();
  return manager;
}
