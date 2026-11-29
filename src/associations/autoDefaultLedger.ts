// One job: remember which masks the automatic default-editor pass has handled (applied once, or taken over by the
// user or an agent), so it never re-asserts a mapping the user changed. Pure: no `vscode` import.
import type { BoardSourceKind } from '../board/boardEntry';

export interface LedgerEntry {
  /** `auto`: the extension wrote the workbench entry. `manual`: a command or the agent acted, or the user did; never touched again. */
  by: 'auto' | 'manual';
  /** The board that caused an `auto` entry. */
  boardId?: string;
  source?: BoardSourceKind;
  /** For `workspace` boards: the workspace (folder or `.code-workspace` URI string) the entry was applied from. */
  workspace?: string;
  /** The causing board's folder (`fsPath`), to tell "gone for good" from "not in this workspace". */
  folder?: string;
}

/** The `globalState` surface this needs. */
export interface LedgerMemento {
  get<T>(key: string, defaultValue?: T): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

export const LEDGER_KEY = 'persephoneBoards.autoDefaultEditor.ledger';

export type LedgerSnapshot = ReadonlyMap<string, LedgerEntry>;

/** One map in `globalState` (user settings are global); keys are lower-case masks. */
export class AutoDefaultLedger {
  constructor(private readonly memento: LedgerMemento) {}

  private read(): Record<string, LedgerEntry> {
    const stored = this.memento.get<Record<string, LedgerEntry>>(LEDGER_KEY);
    return typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? stored : {};
  }

  get(mask: string): LedgerEntry | undefined {
    return this.read()[mask.toLowerCase()];
  }

  has(mask: string): boolean {
    return this.get(mask) !== undefined;
  }

  async set(mask: string, entry: LedgerEntry): Promise<void> {
    await this.memento.update(LEDGER_KEY, { ...this.read(), [mask.toLowerCase()]: entry });
  }

  async delete(mask: string): Promise<void> {
    const all = { ...this.read() };
    delete all[mask.toLowerCase()];
    await this.memento.update(LEDGER_KEY, all);
  }

  list(): [string, LedgerEntry][] {
    return Object.entries(this.read());
  }

  snapshot(): LedgerSnapshot {
    return new Map(this.list());
  }
}
