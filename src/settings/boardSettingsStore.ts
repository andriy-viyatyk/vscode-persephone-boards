// One job: persist board setting values: one record per board id in a Memento, holding only what was
// explicitly set. Takes a narrow port so tests can fake it. Pure of `vscode` at runtime.
import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BoardSettingValue } from '../board/boardSettings';

const RECORD_PREFIX = 'persephoneBoards.settings.';

type StoredRecord = Record<string, unknown>;
type EntryRef = Pick<BoardEntry, 'id' | 'key'>;

/** Own-property read: `constructor` or `toString` in an empty record is "not stored", never the inherited function. */
export function ownStoredValue(record: StoredRecord, id: string): unknown {
  return Object.prototype.hasOwnProperty.call(record, id) ? record[id] : undefined;
}

export class BoardSettingsStore {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly memento: Pick<vscode.Memento, 'get' | 'update'>) {}

  /** The explicitly set plain values of the board (a copy). */
  readRecord(entry: EntryRef): Promise<StoredRecord> {
    return this.enqueue(entry.id, () => ({ ...this.read(entry.id) }));
  }

  /**
   * Stores one value unless `skipIf(previous)` says the write is not needed (decided inside the queue, so
   * concurrent writers cannot interleave). Resolves with the value that was stored before.
   */
  writeValue(
    entry: EntryRef,
    settingId: string,
    value: BoardSettingValue,
    skipIf?: (previous: unknown) => boolean,
  ): Promise<{ written: boolean; previous: unknown }> {
    return this.enqueue(entry.id, async () => {
      const record = this.read(entry.id);
      const previous = ownStoredValue(record, settingId);
      if (skipIf?.(previous)) {
        return { written: false, previous };
      }
      await this.memento.update(RECORD_PREFIX + entry.id, { ...record, [settingId]: value });
      return { written: true, previous };
    });
  }

  /** Removes one stored value; resolves with what was stored. */
  deleteValue(entry: EntryRef, settingId: string): Promise<unknown> {
    return this.enqueue(entry.id, async () => {
      const record = this.read(entry.id);
      if (!Object.prototype.hasOwnProperty.call(record, settingId)) {
        return undefined;
      }
      const { [settingId]: previous, ...rest } = record;
      await this.memento.update(RECORD_PREFIX + entry.id, Object.keys(rest).length > 0 ? rest : undefined);
      return previous;
    });
  }

  /** Removes the whole record; resolves with what was stored. */
  clearRecord(entry: EntryRef): Promise<StoredRecord> {
    return this.enqueue(entry.id, async () => {
      const record = { ...this.read(entry.id) };
      if (Object.keys(record).length > 0) {
        await this.memento.update(RECORD_PREFIX + entry.id, undefined);
      }
      return record;
    });
  }

  private read(boardId: string): StoredRecord {
    const stored = this.memento.get<unknown>(RECORD_PREFIX + boardId);
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as StoredRecord) : {};
  }

  /** Serializes every operation for one board (reads wait for earlier writes). */
  private enqueue<T>(boardId: string, task: () => T | Promise<T>): Promise<T> {
    const previous = this.queues.get(boardId) ?? Promise.resolve();
    const run = previous.then(task, task);
    const tail = run.catch(() => undefined);
    this.queues.set(boardId, tail);
    void tail.then(() => {
      if (this.queues.get(boardId) === tail) {
        this.queues.delete(boardId);
      }
    });
    return run;
  }
}
