// One job: where a board folder comes from, per list, for the Boards view menus. Pure: no `vscode` import.
import * as nodePath from 'node:path';
import { boardFolderKey } from '../extensionSettings/boardFoldersSettings';
import { normalizeWorkspaceEntry } from '../extensionSettings/workspaceBoardsSettings';

/**
 * - `dotBoards`: a direct child of `<workspace folder>/.boards` (a workspace board by location).
 * - `listed`: the board folder itself is a list entry (the only case with a Remove).
 * - `container`: a direct child of a list entry (no per-board entry to remove).
 * - `none`: inside a workspace folder but not covered by the workspace list or `.boards/`.
 * - `outside`: not inside any workspace folder, so it cannot be added to This Workspace.
 */
export type WorkspaceOrigin = 'dotBoards' | 'listed' | 'container' | 'none' | 'outside';
export type AllOrigin = 'listed' | 'container' | 'none';

export interface BoardOrigin {
  workspace: WorkspaceOrigin;
  all: AllOrigin;
}

export interface BoardOriginInput {
  /** File-system path of the board folder. */
  folder: string;
  /** Per workspace folder: its path and its own `workspaceBoards` entries. */
  workspaceFolders: readonly { fsPath: string; entries: readonly string[] }[];
  /** The `boardFolders` entries (as stored). */
  boardFolders: readonly string[];
  homeDir: string;
  /** `<globalStorage>/boards`: boards in it are already available everywhere. */
  globalBoardsFolder?: string;
}

function keyOf(fsPath: string, homeDir: string): string | undefined {
  return boardFolderKey(fsPath, homeDir);
}

/** The key of the folder that contains `fsPath`. */
function parentKey(fsPath: string, homeDir: string): string | undefined {
  return keyOf(nodePath.dirname(fsPath), homeDir);
}

export function boardOrigin(input: BoardOriginInput): BoardOrigin {
  const { homeDir } = input;
  const own = keyOf(input.folder, homeDir);
  const parent = parentKey(input.folder, homeDir);

  let workspace: WorkspaceOrigin = 'outside';
  const insideFolder = input.workspaceFolders.some((workspaceFolder) => {
    const root = keyOf(workspaceFolder.fsPath, homeDir);
    return root !== undefined && own !== undefined && (own === root || own.startsWith(`${root}${nodePath.sep}`) || own.startsWith(`${root}/`));
  });
  if (insideFolder) {
    workspace = 'none';
  }
  for (const workspaceFolder of input.workspaceFolders) {
    if (parent !== undefined && parent === keyOf(nodePath.join(workspaceFolder.fsPath, '.boards'), homeDir)) {
      workspace = 'dotBoards';
      break;
    }
    for (const entry of workspaceFolder.entries) {
      const relative = normalizeWorkspaceEntry(entry);
      if (relative === undefined) {
        continue;
      }
      const entryKey = keyOf(nodePath.join(workspaceFolder.fsPath, relative), homeDir);
      if (entryKey === undefined) {
        continue;
      }
      if (own === entryKey) {
        workspace = 'listed';
      } else if (parent === entryKey && workspace !== 'listed') {
        workspace = 'container';
      }
    }
    if (workspace === 'listed') {
      break;
    }
  }

  let all: AllOrigin = 'none';
  const globalKey = input.globalBoardsFolder === undefined ? undefined : keyOf(input.globalBoardsFolder, homeDir);
  if (globalKey !== undefined && parent === globalKey) {
    all = 'container';
  }
  for (const entry of input.boardFolders) {
    const entryKey = boardFolderKey(entry, homeDir);
    if (entryKey === undefined) {
      continue;
    }
    if (own === entryKey) {
      all = 'listed';
      break;
    }
    if (parent === entryKey) {
      all = 'container';
    }
  }
  return { workspace, all };
}
