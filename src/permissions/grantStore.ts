// One job: persist the user's permission grants in a Memento (one record, serialized writes).
// Takes a narrow Memento so tests can fake it. Pure of `vscode` at runtime.
import { createHash } from 'node:crypto';
import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { canonicalRequestKey, describeRequest, type PrivilegedRequest } from '../board/boardPermissions';

const STORE_KEY = 'persephoneBoards.grants';
/** At most this many remembered folders and files per board place. */
export const MAX_PATH_GRANTS = 200;

export interface StoredGrant {
  /** Readable canonical form of what was granted (tooltip, reset picker). */
  requested: string;
  /** sha256 of the canonical request: a grant is valid only while the board's request hashes the same. */
  hash: string;
  grantedAt: string;
  /** For the reset picker when the board is no longer in the registry. */
  boardId: string;
  folder: string;
  /** The prompt lines of what was granted, joined with "; " (reset picker; no re-parsing of `requested`). */
  words: string;
  /**
   * Folders the user chose to remember (canonical absolute paths): read and list only. Not part of the
   * manifest request, so a re-grant keeps them. Used by US-041 (`rememberFolder`).
   */
  folderGrants: string[];
  /** Files the user chose to remember (canonical absolute paths): read and write that exact file. */
  fileGrants: string[];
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

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, MAX_PATH_GRANTS) : [];
}

/** The list unchanged when it already holds `path`, the list plus `path`, or undefined when the cap is reached. */
function addCapped(list: string[], path: string): string[] | undefined {
  if (list.includes(path)) {
    return list;
  }
  return list.length >= MAX_PATH_GRANTS ? undefined : [...list, path];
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
      const previous = this.get(entry);
      await this.memento.update(STORE_KEY, {
        ...this.read(),
        [grantKeyFor(entry)]: {
          requested: canonicalRequestKey(request),
          hash: requestHash(request),
          grantedAt: new Date().toISOString(),
          boardId: entry.id,
          folder: entry.folder.fsPath,
          words: describeRequest(request).join('; '),
          folderGrants: previous?.folderGrants ?? [],
          fileGrants: previous?.fileGrants ?? [],
        } satisfies StoredGrant,
      });
    });
  }

  /** The remembered folder and file grants of a board place (empty when it has no record). */
  pathGrants(entry: Pick<BoardEntry, 'id' | 'key'>): { folders: readonly string[]; files: readonly string[] } {
    const grant = this.get(entry);
    return { folders: grant?.folderGrants ?? [], files: grant?.fileGrants ?? [] };
  }

  /** Remembers a folder. Resolves false (nothing stored) when the place has no grant record or the cap is reached. */
  addFolderGrant(entry: Pick<BoardEntry, 'id' | 'key'>, path: string): Promise<boolean> {
    return this.changePathGrants(entry, 'folderGrants', (list) => addCapped(list, path));
  }

  /** Remembers a file. Same rules as `addFolderGrant`. */
  addFileGrant(entry: Pick<BoardEntry, 'id' | 'key'>, path: string): Promise<boolean> {
    return this.changePathGrants(entry, 'fileGrants', (list) => addCapped(list, path));
  }

  async removeFolderGrant(entry: Pick<BoardEntry, 'id' | 'key'>, path: string): Promise<void> {
    await this.changePathGrants(entry, 'folderGrants', (list) => list.filter((item) => item !== path));
  }

  async removeFileGrant(entry: Pick<BoardEntry, 'id' | 'key'>, path: string): Promise<void> {
    await this.changePathGrants(entry, 'fileGrants', (list) => list.filter((item) => item !== path));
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

  /** Applies `change` to one path list of an existing record; `change` returning undefined refuses the change. */
  private changePathGrants(
    entry: Pick<BoardEntry, 'id' | 'key'>,
    field: 'folderGrants' | 'fileGrants',
    change: (list: string[]) => string[] | undefined,
  ): Promise<boolean> {
    return this.enqueue(async () => {
      const record = this.read();
      const key = grantKeyFor(entry);
      if (!Object.prototype.hasOwnProperty.call(record, key)) {
        return false;
      }
      const next = change(record[key][field]);
      if (!next) {
        return false;
      }
      if (next !== record[key][field]) {
        await this.memento.update(STORE_KEY, { ...record, [key]: { ...record[key], [field]: next } });
      }
      return true;
    });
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
          words: typeof grant.words === 'string' ? grant.words : '',
          folderGrants: stringList(grant.folderGrants),
          fileGrants: stringList(grant.fileGrants),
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
