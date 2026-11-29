import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardLogger, BoardSourceKind } from './boardEntry';
import { normalizeWorkspaceEntry, WORKSPACE_ROOT_ENTRY } from '../extensionSettings/workspaceBoardsSettings';

export const BOARD_FOLDERS_SETTING = 'boardFolders';
export const WORKSPACE_BOARDS_SETTING = 'workspaceBoards';
export const CONFIG_SECTION = 'persephoneBoards';

/** A folder whose direct children are candidate board folders, in precedence order. */
export interface BoardContainer {
  uri: vscode.Uri;
  kind: BoardSourceKind;
  /** When true the container itself may be a board (a `boardFolders` entry with a manifest). */
  selfMayBeBoard: boolean;
  /** Base folder and path prefix for the watcher globs (the base must exist for workspace). */
  watchBase: vscode.Uri;
  watchPrefix: string;
  /**
   * Set for a `workspaceBoards` entry: the workspace folder it must stay inside. The registry checks the real path of the
   * entry against the real path of this folder (the setting is repo-controlled; a symlink must not lead out).
   */
  mustStayInside?: vscode.Uri;
}

/** Everything the registry needs from the outside world; injectable for tests. */
export interface BoardSourceEnvironment {
  workspaceFolders(): readonly vscode.Uri[];
  configuredFolders(): readonly string[];
  /** The `persephoneBoards.workspaceBoards` values of one workspace folder (folder and workspace values only, never the user's). */
  workspaceBoardEntries(folder: vscode.Uri): readonly string[];
  /** Resolves links of a `file:` path; when absent the containment check of `workspaceBoards` entries is lexical only. */
  realpath?(fsPath: string): Promise<string>;
  readonly globalStorage: vscode.Uri;
  readonly homeDir: string;
  /** Fires when workspace folders or the `boardFolders` / `workspaceBoards` settings change. */
  readonly onDidChangeSources: vscode.Event<void>;
}

/** Expand `~` and `${userHome}`; returns undefined for blank or non-absolute results. */
export function expandUserPath(entry: string, homeDir: string): string | undefined {
  let value = entry.trim();
  if (!value) {
    return undefined;
  }
  value = value.replace(/\$\{userHome\}/g, homeDir);
  if (value === '~' || value.startsWith('~/') || value.startsWith('~\\')) {
    value = homeDir + value.slice(1);
  }
  return path.isAbsolute(value) ? path.normalize(value) : undefined;
}

/** Normalized folder key: fsPath without trailing separators, lowercased on win32/darwin. */
export function folderKey(uri: vscode.Uri): string {
  let key = uri.fsPath.replace(/[\\/]+$/, '');
  if (process.platform === 'win32' || process.platform === 'darwin') {
    key = key.toLowerCase();
  }
  return key;
}

/**
 * Containers in precedence order: per workspace folder its `.boards/` then its `workspaceBoards` entries (all `workspace`),
 * then `boardFolders`, then global storage.
 */
export function resolveContainers(env: BoardSourceEnvironment, log: BoardLogger): BoardContainer[] {
  const containers: BoardContainer[] = [];
  for (const folder of env.workspaceFolders()) {
    containers.push({
      uri: vscode.Uri.joinPath(folder, '.boards'),
      kind: 'workspace',
      selfMayBeBoard: false,
      watchBase: folder,
      watchPrefix: '.boards/',
    });
    for (const entry of env.workspaceBoardEntries(folder)) {
      const relative = normalizeWorkspaceEntry(entry);
      if (relative === undefined) {
        log.warn(`${CONFIG_SECTION}.${WORKSPACE_BOARDS_SETTING}: ignoring "${String(entry)}" (must be a relative path inside the workspace folder; absolute paths and ".." are not allowed).`);
        continue;
      }
      const isRoot = relative === WORKSPACE_ROOT_ENTRY;
      containers.push({
        uri: isRoot ? folder : vscode.Uri.joinPath(folder, relative),
        kind: 'workspace',
        selfMayBeBoard: true,
        watchBase: folder,
        watchPrefix: isRoot ? '' : `${relative}/`,
        mustStayInside: folder,
      });
    }
  }
  for (const entry of env.configuredFolders()) {
    if (typeof entry !== 'string') {
      continue;
    }
    const expanded = expandUserPath(entry, env.homeDir);
    if (!expanded) {
      log.warn(`${CONFIG_SECTION}.${BOARD_FOLDERS_SETTING}: ignoring "${String(entry)}" (must be an absolute path, "~" or "\${userHome}" allowed).`);
      continue;
    }
    const uri = vscode.Uri.file(expanded);
    containers.push({ uri, kind: 'folders', selfMayBeBoard: true, watchBase: uri, watchPrefix: '' });
  }
  containers.push({
    uri: vscode.Uri.joinPath(env.globalStorage, 'boards'),
    kind: 'global',
    selfMayBeBoard: false,
    watchBase: env.globalStorage,
    watchPrefix: 'boards/',
  });
  return containers;
}

/**
 * The folder's own `workspaceBoards` value (workspace-folder value, else the workspace value of a single-folder workspace).
 * The user value is ignored on purpose: a `resource`-scoped value in user settings must not become "relative to every folder".
 */
export function readWorkspaceBoardEntries(folder: vscode.Uri): readonly string[] {
  const inspected = vscode.workspace.getConfiguration(CONFIG_SECTION, folder).inspect<unknown>(WORKSPACE_BOARDS_SETTING);
  const value = inspected?.workspaceFolderValue ?? inspected?.workspaceValue;
  return Array.isArray(value) ? value : [];
}

/** Writes the folder's `workspaceBoards` list (undefined removes the key). */
export async function writeWorkspaceBoardEntries(folder: vscode.Uri, value: string[] | undefined): Promise<void> {
  const configuration = vscode.workspace.getConfiguration(CONFIG_SECTION, folder);
  try {
    await configuration.update(WORKSPACE_BOARDS_SETTING, value, vscode.ConfigurationTarget.WorkspaceFolder);
  } catch (error) {
    // A single-folder workspace may refuse the folder target; its workspace settings are the same `.vscode/settings.json`.
    if ((vscode.workspace.workspaceFolders ?? []).length !== 1) {
      throw error;
    }
    await configuration.update(WORKSPACE_BOARDS_SETTING, value, vscode.ConfigurationTarget.Workspace);
  }
}

/**
 * The real environment. `workspaceFolders` can be overridden (tests); `onDidChangeSources` then
 * only reacts to the setting.
 */
export function createVsCodeEnvironment(
  globalStorage: vscode.Uri,
  workspaceFoldersOverride?: () => readonly vscode.Uri[],
): BoardSourceEnvironment & vscode.Disposable {
  const emitter = new vscode.EventEmitter<void>();
  const subscriptions: vscode.Disposable[] = [
    emitter,
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(`${CONFIG_SECTION}.${BOARD_FOLDERS_SETTING}`) || event.affectsConfiguration(`${CONFIG_SECTION}.${WORKSPACE_BOARDS_SETTING}`)) {
        emitter.fire();
      }
    }),
  ];
  if (!workspaceFoldersOverride) {
    subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => emitter.fire()));
  }
  return {
    workspaceFolders: workspaceFoldersOverride ?? (() => (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri)),
    configuredFolders: () => vscode.workspace.getConfiguration(CONFIG_SECTION).get<string[]>(BOARD_FOLDERS_SETTING, []),
    workspaceBoardEntries: readWorkspaceBoardEntries,
    realpath: (fsPath) => fs.promises.realpath(fsPath),
    globalStorage,
    homeDir: os.homedir(),
    onDidChangeSources: emitter.event,
    dispose: () => vscode.Disposable.from(...subscriptions).dispose(),
  };
}
