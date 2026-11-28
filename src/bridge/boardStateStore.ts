// One job: validate and persist per-board state in a Memento. Takes a Memento so tests can fake it.
import type * as vscode from 'vscode';
import { assertWithinStoreLimit, validateStateKey, validateStateValue } from './jsonLimits';
import type { JsonValue } from './protocol';

const KEY_PREFIX = 'persephoneBoards.state.';

type StateRecord = Record<string, JsonValue>;

export type StateLookup = { found: true; value: JsonValue } | { found: false };

export class BoardStateStore {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly memento: Pick<vscode.Memento, 'get' | 'update'>) {}

  async get(boardId: string, key: unknown): Promise<StateLookup> {
    const validKey = validateStateKey(key);
    return this.enqueue(boardId, (): StateLookup => {
      const record = this.read(boardId);
      return Object.prototype.hasOwnProperty.call(record, validKey)
        ? { found: true, value: record[validKey] }
        : { found: false };
    });
  }

  async set(boardId: string, key: unknown, value: unknown): Promise<void> {
    const validKey = validateStateKey(key);
    const validValue = validateStateValue(value);
    await this.enqueue(boardId, async () => {
      const next: StateRecord = { ...this.read(boardId), [validKey]: validValue };
      assertWithinStoreLimit(next);
      await this.memento.update(KEY_PREFIX + boardId, next);
    });
  }

  async delete(boardId: string, key: unknown): Promise<boolean> {
    const validKey = validateStateKey(key);
    return this.enqueue(boardId, async () => {
      const record = this.read(boardId);
      if (!Object.prototype.hasOwnProperty.call(record, validKey)) {
        return false;
      }
      const next = { ...record };
      delete next[validKey];
      await this.memento.update(KEY_PREFIX + boardId, next);
      return true;
    });
  }

  async keys(boardId: string): Promise<string[]> {
    // Persephone: `Object.keys(...).sort()` (default code-unit order).
    return this.enqueue(boardId, () => Object.keys(this.read(boardId)).sort());
  }

  private read(boardId: string): StateRecord {
    const stored = this.memento.get<unknown>(KEY_PREFIX + boardId);
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as StateRecord) : {};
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
