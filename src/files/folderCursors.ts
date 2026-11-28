// Single-use, five-minute cursors of `listFolder` (one store per panel, cleared on page start). Injected clock and id
// source. No `vscode` import.
import { randomUUID } from 'node:crypto';
import { FOLDER_CURSOR_TTL_MS } from './fileLimits';

export interface FolderEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  mtime: number;
}

export interface FolderCursor {
  root: string;
  entries: FolderEntry[];
  offset: number;
  expires: number;
  truncated: boolean;
}

export class FolderCursorStore {
  private readonly cursors = new Map<string, FolderCursor>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = randomUUID,
  ) {}

  create(root: string, entries: FolderEntry[], truncated: boolean): FolderCursor {
    return { root, entries, offset: 0, expires: this.now() + FOLDER_CURSOR_TTL_MS, truncated };
  }

  /** Stores a cursor under a fresh id and returns the id. */
  put(cursor: FolderCursor): string {
    const id = this.newId();
    this.cursors.set(id, cursor);
    return id;
  }

  /** Removes and returns the cursor (single use); `undefined` when unknown or already used. */
  take(id: string): FolderCursor | undefined {
    const cursor = this.cursors.get(id);
    this.cursors.delete(id);
    return cursor;
  }

  isExpired(cursor: FolderCursor): boolean {
    return cursor.expires < this.now();
  }

  clear(): void {
    this.cursors.clear();
  }
}
