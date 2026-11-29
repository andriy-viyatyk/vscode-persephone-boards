// One job: the pure list rules of `persephoneBoards.boardFolders` edited from the Settings page. `~` and `${userHome}` are
// expanded by `expandUserPath` (never reimplemented here). No `vscode` runtime import.
import { expandUserPath } from '../board/boardSources';

/** The comparison key of an entry or folder (expanded, no trailing separator, case-folded on win32/darwin), or undefined. */
export function boardFolderKey(entry: string, homeDir: string): string | undefined {
  const expanded = expandUserPath(entry, homeDir);
  if (expanded === undefined) {
    return undefined;
  }
  const trimmed = expanded.replace(/[\\/]+$/, '');
  return process.platform === 'win32' || process.platform === 'darwin' ? trimmed.toLowerCase() : trimmed;
}

/** The list to write after adding `folder`, or undefined when it is refused (blank, not absolute) or already listed. */
export function addBoardFolder(list: readonly string[], folder: string, homeDir: string): string[] | undefined {
  const value = folder.trim();
  const key = boardFolderKey(value, homeDir);
  if (key === undefined) {
    return undefined;
  }
  if (list.some((existing) => boardFolderKey(existing, homeDir) === key)) {
    return undefined;
  }
  return [...list, value];
}

/** The value to write after removing the exactly matching entry; undefined when nothing is left (back to the default). */
export function removeBoardFolder(list: readonly string[], value: string): string[] | undefined {
  const next = list.filter((entry) => entry !== value);
  return next.length === 0 ? undefined : next;
}

/** The exact stored entry that names `folder` (a `~` entry matches its expansion), for Remove; undefined when not listed. */
export function findOwnFolderEntry(list: readonly string[], folder: string, homeDir: string): string | undefined {
  const key = boardFolderKey(folder, homeDir);
  return key === undefined ? undefined : list.find((entry) => boardFolderKey(entry, homeDir) === key);
}
