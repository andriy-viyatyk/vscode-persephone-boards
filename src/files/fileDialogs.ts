// The VS Code adapters of the three file dialogs (D6): `showOpenDialog` / `showSaveDialog`, the last directory per dialog
// kind in `workspaceState`, `file:` results only.
import * as nodeFs from 'node:fs/promises';
import * as nodeOs from 'node:os';
import * as nodePath from 'node:path';
import * as vscode from 'vscode';
import { coded } from './fileErrors';
import {
  coerceDialogParams,
  resolveDefaultPath,
  type CommonFolderRoots,
  type DialogKind,
  type DialogParams,
} from './commonFolders';

/** The page-facing results: arrays for the open dialogs, a string for save, `undefined` on cancel. */
export interface FileDialogsPort {
  openFile(params: unknown): Promise<string[] | undefined>;
  saveFile(params: unknown): Promise<string | undefined>;
  openFolder(params: unknown): Promise<string[] | undefined>;
}

const MEMORY_KEY = (kind: DialogKind): string => `persephoneBoards.dialogDir.${kind}`;

export function commonFolderRoots(globalStorageUri: vscode.Uri): CommonFolderRoots {
  const userData = nodePath.dirname(nodePath.dirname(globalStorageUri.fsPath));
  return { home: nodeOs.homedir(), tmp: nodeOs.tmpdir(), userData, appData: nodePath.dirname(userData), appRoot: vscode.env.appRoot };
}

function filePath(uri: vscode.Uri): string {
  if (uri.scheme !== 'file') {
    throw coded('io-error', 'The selected location is not a local file.');
  }
  return uri.fsPath;
}

function filtersOf(params: DialogParams): Record<string, string[]> | undefined {
  if (!params.filters?.length) {
    return undefined;
  }
  return Object.fromEntries(params.filters.map((filter) => [filter.name, filter.extensions]));
}

export function createVsCodeFileDialogs(memory: Pick<vscode.Memento, 'get' | 'update'>, roots: CommonFolderRoots): FileDialogsPort {
  const remembered = async (kind: DialogKind): Promise<string | undefined> => {
    const dir = memory.get<string>(MEMORY_KEY(kind));
    if (!dir) {
      return undefined;
    }
    return (await nodeFs.stat(dir).then((stat) => stat.isDirectory(), () => false)) ? dir : undefined;
  };
  const remember = async (kind: DialogKind, picked: string): Promise<void> => {
    await memory.update(MEMORY_KEY(kind), kind === 'folder' ? picked : nodePath.dirname(picked));
  };
  const defaultUri = async (kind: DialogKind, params: DialogParams): Promise<vscode.Uri | undefined> => {
    const path = resolveDefaultPath({ defaultPath: params.defaultPath, location: params.location, remembered: await remembered(kind), roots, platform: process.platform });
    return path && nodePath.isAbsolute(path) ? vscode.Uri.file(path) : undefined;
  };
  return {
    async openFile(raw) {
      const params = coerceDialogParams(raw);
      const result = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        canSelectFolders: false,
        canSelectMany: params.multiSelections === true,
        filters: filtersOf(params),
        title: params.title,
        defaultUri: await defaultUri('open', params),
      });
      if (!result || result.length === 0) {
        return undefined;
      }
      const paths = result.map(filePath);
      await remember('open', paths[0]);
      return paths;
    },
    async saveFile(raw) {
      const params = coerceDialogParams(raw);
      const result = await vscode.window.showSaveDialog({ filters: filtersOf(params), title: params.title, defaultUri: await defaultUri('save', params) });
      if (!result) {
        return undefined;
      }
      const path = filePath(result);
      await remember('save', path);
      return path;
    },
    async openFolder(raw) {
      const params = coerceDialogParams(raw);
      const result = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: params.multiSelections === true,
        title: params.title,
        defaultUri: await defaultUri('folder', params),
      });
      if (!result || result.length === 0) {
        return undefined;
      }
      const paths = result.map(filePath);
      await remember('folder', paths[0]);
      return paths;
    },
  };
}
