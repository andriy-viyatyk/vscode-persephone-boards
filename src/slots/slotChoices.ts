import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { SLOTS, type SlotId } from './slotTable';

export const SLOT_CHOICES_KEY = 'persephoneBoards.viewSlots';

export interface SlotChoice {
  boardKey: string;
  boardId: string;
}

const KNOWN: ReadonlySet<string> = new Set(SLOTS.map((slot) => slot.id));

/** Which board each view slot shows (workspaceState: per workspace, never synced). Writes are serialized. */
export class SlotChoices {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly storage: Pick<vscode.Memento, 'get' | 'update'>) {}

  all(): Partial<Record<SlotId, SlotChoice>> {
    return this.read();
  }

  get(slot: SlotId): SlotChoice | undefined {
    return this.read()[slot];
  }

  set(slot: SlotId, choice: SlotChoice): Promise<void> {
    return this.write((all) => {
      all[slot] = { boardKey: choice.boardKey, boardId: choice.boardId };
    });
  }

  clear(slot: SlotId): Promise<void> {
    return this.write((all) => {
      delete all[slot];
    });
  }

  private write(change: (all: Partial<Record<SlotId, SlotChoice>>) => void): Promise<void> {
    const run = this.queue.then(() => {
      const all = this.read();
      change(all);
      return this.storage.update(SLOT_CHOICES_KEY, all);
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private read(): Partial<Record<SlotId, SlotChoice>> {
    const raw = this.storage.get<unknown>(SLOT_CHOICES_KEY);
    const result: Partial<Record<SlotId, SlotChoice>> = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return result;
    }
    for (const [slot, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!KNOWN.has(slot) || !value || typeof value !== 'object') {
        continue;
      }
      const { boardKey, boardId } = value as Record<string, unknown>;
      if (typeof boardKey === 'string' && typeof boardId === 'string') {
        result[slot as SlotId] = { boardKey, boardId };
      }
    }
    return result;
  }
}

export interface BoardLookup {
  get(key: string): BoardEntry | undefined;
  list(): readonly BoardEntry[];
}

/** Resolves a choice like a restored tab: by folder key, else the unique board with that id. */
export function resolveChoice(lookup: BoardLookup, choice: SlotChoice): BoardEntry | undefined {
  const byKey = lookup.get(choice.boardKey);
  if (byKey) {
    return byKey;
  }
  const sameId = lookup.list().filter((candidate) => candidate.id === choice.boardId);
  return sameId.length === 1 ? sameId[0] : undefined;
}
