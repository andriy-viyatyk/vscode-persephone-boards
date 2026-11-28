// `listFolder`: a port of Persephone's `listBoardFolder` (`rpc/files.ts:43-154`). Option validation with the exact
// messages, a walk over `node:fs` that skips symlinks and junctions, masks, and paging through single-use cursors.
// The root is re-authorised on every page. No `vscode` import.
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import type { PathPlatform } from '../fs/boardPaths';
import type { BoardFileAccess } from './boardFileAccess';
import { coded, deniedError, errorMessage } from './fileErrors';
import { MAX_FOLDER_DEPTH, MAX_FOLDER_PAGE_SIZE, MAX_FOLDER_RESULTS } from './fileLimits';
import { FolderCursorStore, type FolderCursor, type FolderEntry } from './folderCursors';
import { BridgeFailure } from '../bridge/protocol';

export interface FolderPage {
  entries: FolderEntry[];
  nextCursor?: string;
  truncated: boolean;
}

interface FolderOptions {
  recursive: boolean;
  limit: number;
  masks?: string[];
  cursor?: string;
}

export function parseFolderOptions(value: unknown): FolderOptions {
  const raw = value === undefined ? {} : value;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw coded('invalid-argument', 'Folder listing options must be an object.');
  }
  const options = raw as Record<string, unknown>;
  if (options.recursive !== undefined && typeof options.recursive !== 'boolean') {
    throw coded('invalid-argument', 'recursive must be a boolean.');
  }
  const limit = options.limit;
  if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1)) {
    throw coded('invalid-argument', 'limit must be a positive integer.');
  }
  if (((limit as number | undefined) ?? 500) > MAX_FOLDER_PAGE_SIZE) {
    throw coded('too-many-entries', `A folder page can contain at most ${MAX_FOLDER_PAGE_SIZE} entries.`);
  }
  if (options.cursor !== undefined && typeof options.cursor !== 'string') {
    throw coded('invalid-argument', 'cursor must be a string.');
  }
  const masks = options.masks;
  if (
    masks !== undefined &&
    (!Array.isArray(masks) || masks.length > 32 || masks.some((mask) => typeof mask !== 'string' || mask.length > 256 || /[\\/]/.test(mask)))
  ) {
    throw coded('invalid-argument', 'masks must contain at most 32 basename masks of at most 256 characters using only * and ? as wildcard operators.');
  }
  return {
    recursive: (options.recursive as boolean | undefined) ?? false,
    limit: (limit as number | undefined) ?? MAX_FOLDER_PAGE_SIZE,
    masks: masks as string[] | undefined,
    cursor: options.cursor as string | undefined,
  };
}

/** Basename masks with `*` and `?`; case-insensitive on Windows only (Persephone: `pathsAreCaseInsensitive`). */
export function maskMatches(name: string, masks: string[] | undefined, platform: PathPlatform): boolean {
  if (!masks?.length) {
    return true;
  }
  const flags = platform === 'win32' ? 'i' : '';
  return masks
    .map((mask) => [...mask].map((character) => (character === '*' ? '.*' : character === '?' ? '.' : character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join(''))
    .some((pattern) => new RegExp(`^${pattern}$`, flags).test(name));
}

export class FolderLister {
  constructor(
    private readonly access: BoardFileAccess,
    private readonly cursors: FolderCursorStore,
    private readonly platform: PathPlatform = process.platform,
  ) {}

  async list(requestedPath: unknown, rawOptions: unknown): Promise<FolderPage> {
    if (typeof requestedPath !== 'string') {
      throw coded('invalid-argument', 'A folder path is required.');
    }
    const options = parseFolderOptions(rawOptions);
    let cursor: FolderCursor;
    if (options.cursor) {
      const found = this.cursors.take(options.cursor);
      if (!found) {
        throw coded('invalid-argument', 'The folder cursor is invalid.');
      }
      if (this.cursors.isExpired(found)) {
        throw coded('cursor-expired', 'The folder cursor has expired.');
      }
      try {
        await this.access.authorize(found.root, 'list');
      } catch {
        throw coded('permission-denied', errorMessage(deniedError()));
      }
      cursor = found;
    } else {
      cursor = await this.firstPage(requestedPath, options);
    }
    const end = Math.min(cursor.offset + options.limit, cursor.entries.length);
    const entries = cursor.entries.slice(cursor.offset, end);
    cursor.offset = end;
    const nextCursor = end < cursor.entries.length ? this.cursors.put(cursor) : undefined;
    return { entries, ...(nextCursor ? { nextCursor } : {}), truncated: cursor.truncated };
  }

  private async firstPage(requestedPath: string, options: FolderOptions): Promise<FolderCursor> {
    let root: string;
    try {
      root = await this.access.authorize(requestedPath, 'list');
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
        throw coded('not-found', 'The folder does not exist.');
      }
      throw coded('permission-denied', errorMessage(error));
    }
    const rootStat = await nodeFs.stat(root).catch((): undefined => undefined);
    if (!rootStat) {
      throw coded('not-found', 'The folder does not exist.');
    }
    if (!rootStat.isDirectory()) {
      throw coded('not-directory', 'The requested path is not a folder.');
    }
    const entries: FolderEntry[] = [];
    let truncated = false;
    const visit = async (directory: string, depth: number): Promise<void> => {
      if (depth > MAX_FOLDER_DEPTH) {
        throw coded('depth-limit', `Folder recursion exceeds the depth limit of ${MAX_FOLDER_DEPTH}.`);
      }
      // Re-authorised per directory (cheap); the children of an authorised folder that are not links are inside the same grant.
      await this.access.authorize(directory, 'list');
      let children;
      try {
        children = await nodeFs.readdir(directory, { withFileTypes: true });
      } catch (error: unknown) {
        throw coded('io-error', errorMessage(error) || 'Could not read the folder.');
      }
      for (const child of children) {
        const childPath = nodePath.join(directory, child.name);
        const stat = await nodeFs.lstat(childPath);
        if (stat.isSymbolicLink()) {
          continue;
        }
        const isDirectory = stat.isDirectory();
        if (isDirectory || maskMatches(child.name, options.masks, this.platform)) {
          if (entries.length >= MAX_FOLDER_RESULTS) {
            truncated = true;
            return;
          }
          entries.push({ name: child.name, path: childPath, isDirectory, size: isDirectory ? 0 : stat.size, mtime: stat.mtimeMs });
        }
        if (options.recursive && isDirectory) {
          await visit(childPath, depth + 1);
        }
        if (truncated) {
          return;
        }
      }
    };
    try {
      await visit(root, 0);
    } catch (error: unknown) {
      if (error instanceof BridgeFailure) {
        throw error;
      }
      throw coded('io-error', errorMessage(error) || 'Could not list the folder.');
    }
    return this.cursors.create(root, entries, truncated);
  }
}

