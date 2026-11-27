// One job: persist the user's permission grants in a Memento (one record, serialized writes).
// Takes a narrow Memento so tests can fake it. Pure of `vscode` at runtime.
import { createHash } from 'node:crypto';
import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { canonicalRequestKey, type PrivilegedRequest } from '../board/boardPermissions';

const STORE_KEY = 'persephoneBoards.grants';

export interface StoredGrant {
  /** Readable canonical form of what was granted (tooltip, reset picker). */
  requested: string;
  /** sha256 of the canonical request: a grant is valid only while the board's request hashes the same. */
  hash: string;
  grantedAt: string;
  /** For the reset picker when the board is no longer in the registry. */
  boardId: string;
  folder: string;
}

export interface ListedGrant extends StoredGrant {
  grantKey: string;
}

/**
 * The grant belongs to a place, not only a name: the board id comes from the manifest, so a cloned
 * repo could declare the id of a board the user already granted. The folder key closes that.
 */
export function grantKeyFor(entry: Pick<BoardEntry, 'id' | 'key'>): string {
  return `${entry.id}|${entry.key}`;
}

export function requestHash(request: PrivilegedRequest): string {
  return createHash('sha256').update(canonicalRequestKey(request)).digest('hex');
}

type GrantRecord = Record<string, StoredGrant>;

export class GrantStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly memento: Pick<vscode.Memento, 'get' | 'update'>) {}

  /** The stored grant for this board place, or undefined. Synchronous (the effective check needs it). */
  get(entry: Pick<BoardEntry, 'id' | 'key'>): StoredGrant | undefined {
    const record = this.read();
    const key = grantKeyFor(entry);
    return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
  }

  set(entry: Pick<BoardEntry, 'id' | 'key' | 'folder'>, request: PrivilegedRequest): Promise<void> {
    return this.enqueue(async () => {
      await this.memento.update(STORE_KEY, {
        ...this.read(),
        [grantKeyFor(entry)]: {
          requested: canonicalRequestKey(request),
          hash: requestHash(request),
          grantedAt: new Date().toISOString(),
          boardId: entry.id,
          folder: entry.folder.fsPath,
        } satisfies StoredGrant,
      });
    });
  }

  clear(entry: Pick<BoardEntry, 'id' | 'key'>): Promise<void> {
    return this.clearKey(grantKeyFor(entry));
  }

  clearKey(grantKey: string): Promise<void> {
    return this.enqueue(async () => {
      const record = this.read();
      if (Object.prototype.hasOwnProperty.call(record, grantKey)) {
        const next = { ...record };
        delete next[grantKey];
        await this.memento.update(STORE_KEY, next);
      }
    });
  }

  clearAll(): Promise<void> {
    return this.enqueue(async () => {
      await this.memento.update(STORE_KEY, {});
    });
  }

  list(): ListedGrant[] {
    return Object.entries(this.read()).map(([grantKey, grant]) => ({ grantKey, ...grant }));
  }

  private read(): GrantRecord {
    const stored = this.memento.get<unknown>(STORE_KEY);
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
      return {};
    }
    const record: GrantRecord = {};
    for (const [key, value] of Object.entries(stored)) {
      if (value && typeof value === 'object' && typeof (value as StoredGrant).hash === 'string') {
        const grant = value as Partial<StoredGrant>;
        record[key] = {
          requested: typeof grant.requested === 'string' ? grant.requested : '',
          hash: grant.hash as string,
          grantedAt: typeof grant.grantedAt === 'string' ? grant.grantedAt : '',
          boardId: typeof grant.boardId === 'string' ? grant.boardId : key.split('|')[0],
          folder: typeof grant.folder === 'string' ? grant.folder : '',
        };
      }
    }
    return record;
  }

  private enqueue<T>(task: () => T | Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
