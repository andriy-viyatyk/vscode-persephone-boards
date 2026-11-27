import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardLogger, BoardSourceKind } from './boardEntry';

export const BOARD_FOLDERS_SETTING = 'boardFolders';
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
}

/** Everything the registry needs from the outside world; injectable for tests. */
export interface BoardSourceEnvironment {
  workspaceFolders(): readonly vscode.Uri[];
  configuredFolders(): readonly string[];
  readonly globalStorage: vscode.Uri;
  readonly homeDir: string;
  /** Fires when workspace folders or the `boardFolders` setting change. */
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

/** Containers in precedence order: workspace `.boards/`, `boardFolders`, global storage. */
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
      if (event.affectsConfiguration(`${CONFIG_SECTION}.${BOARD_FOLDERS_SETTING}`)) {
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
    globalStorage,
    homeDir: os.homedir(),
    onDidChangeSources: emitter.event,
    dispose: () => vscode.Disposable.from(...subscriptions).dispose(),
  };
}
