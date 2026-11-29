// One job: the pure list rules of `persephoneBoards.workspaceBoards` (board folders or containers of boards, relative to a
// workspace folder). The setting lives in `.vscode/settings.json`, so it is repo-controlled: only entries that stay lexically
// inside the folder are valid. No `vscode` runtime import.
import * as nodePath from 'node:path';
import { isCaseInsensitive, relativeUnder, type PathPlatform } from '../fs/boardPaths';

/** The valid spelling of the workspace folder itself. */
export const WORKSPACE_ROOT_ENTRY = '.';

const DRIVE_OR_UNC = /^([A-Za-z]:|[\\/]{2})/;

/**
 * The `/`-separated relative path of an entry, `.` for the workspace folder itself, or undefined when the entry is blank,
 * absolute, uses `~` / `${userHome}`, or escapes the folder with `..`.
 */
export function normalizeWorkspaceEntry(entry: unknown): string | undefined {
  if (typeof entry !== 'string') {
    return undefined;
  }
  const value = entry.trim();
  if (!value || value.includes('${') || value.startsWith('~')) {
    return undefined;
  }
  if (nodePath.posix.isAbsolute(value) || nodePath.win32.isAbsolute(value) || DRIVE_OR_UNC.test(value) || value.startsWith('/') || value.startsWith('\\')) {
    return undefined;
  }
  const segments: string[] = [];
  for (const segment of value.replace(/\\/g, '/').split('/')) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (segments.length === 0) {
        return undefined;
      }
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return segments.length === 0 ? WORKSPACE_ROOT_ENTRY : segments.join('/');
}

function comparable(entry: string, platform: PathPlatform): string | undefined {
  const normalized = normalizeWorkspaceEntry(entry);
  if (normalized === undefined) {
    return undefined;
  }
  return isCaseInsensitive(platform) ? normalized.toLowerCase() : normalized;
}

/** The list to write after adding `relative`, or undefined when it is refused or already listed. */
export function addWorkspaceBoard(list: readonly string[], relative: string, platform: PathPlatform = process.platform): string[] | undefined {
  const normalized = normalizeWorkspaceEntry(relative);
  const key = comparable(relative, platform);
  if (normalized === undefined || key === undefined) {
    return undefined;
  }
  if (list.some((existing) => comparable(existing, platform) === key)) {
    return undefined;
  }
  return [...list, normalized];
}

/** The value to write after removing the exactly matching entry; undefined when nothing is left (back to the default). */
export function removeWorkspaceBoard(list: readonly string[], value: string): string[] | undefined {
  const next = list.filter((entry) => entry !== value);
  return next.length === 0 ? undefined : next;
}

/** The exact stored entry that names `relative` (after normalization), for Remove. */
export function findWorkspaceEntry(list: readonly string[], relative: string, platform: PathPlatform = process.platform): string | undefined {
  const key = comparable(relative, platform);
  return key === undefined ? undefined : list.find((entry) => comparable(entry, platform) === key);
}

/** `boardFsPath` relative to `folderFsPath` (`/`-separated, `.` for the folder itself), or undefined when it is not inside. */
export function relativeToFolder(folderFsPath: string, boardFsPath: string, platform: PathPlatform = process.platform): string | undefined {
  const segments = relativeUnder(folderFsPath, boardFsPath, platform);
  if (!segments) {
    return undefined;
  }
  return segments.length === 0 ? WORKSPACE_ROOT_ENTRY : segments.join('/');
}
