import * as os from 'node:os';
import * as vscode from 'vscode';
import type { BoardSourceEnvironment } from '../../board/boardSources';

export function fixtureEnvironment(folders: string[], globalDir: string): BoardSourceEnvironment {
  return {
    workspaceFolders: () => [],
    configuredFolders: () => folders,
    workspaceBoardEntries: () => [],
    globalStorage: vscode.Uri.file(globalDir),
    homeDir: os.homedir(),
    onDidChangeSources: new vscode.EventEmitter<void>().event,
  };
}
