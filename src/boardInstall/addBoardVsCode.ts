// One job: the VS Code side of Add Board: adapters for the controller's ports, the commands, and the per-board origin the
// Boards view menus use. Behaviour lives in `addBoardController.ts` and `boardOrigin.ts`.
import * as nodePath from 'node:path';
import * as os from 'node:os';
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { BOARD_MANIFEST_FILE } from '../board/boardManifest';
import type { BoardRegistry } from '../board/boardRegistry';
import { BOARD_FOLDERS_SETTING, CONFIG_SECTION, readWorkspaceBoardEntries, WORKSPACE_BOARDS_SETTING, writeWorkspaceBoardEntries } from '../board/boardSources';
import { readBoardFoldersSetting, writeBoardFoldersSetting } from '../extensionSettings/extensionSettingsPorts';
import { boardKeyOf } from '../host/boardPicker';
import { AddBoardController, type AddBoardPorts } from './addBoardController';
import { boardOrigin, type BoardOrigin } from './boardOrigin';

export const SUGGEST_SETTING = 'suggestAddingBoards';
export const ADD_BOARD_COMMAND = 'persephoneBoards.addBoard';
export const ADD_TO_THIS_WORKSPACE_COMMAND = 'persephoneBoards.addToThisWorkspace';
export const REMOVE_FROM_THIS_WORKSPACE_COMMAND = 'persephoneBoards.removeFromThisWorkspace';
export const ADD_TO_ALL_WORKSPACES_COMMAND = 'persephoneBoards.addToAllWorkspaces';
export const REMOVE_FROM_ALL_WORKSPACES_COMMAND = 'persephoneBoards.removeFromAllWorkspaces';

const folderUri = (fsPath: string): vscode.Uri => vscode.Uri.file(fsPath);

const writeWorkspaceBoards = (folderFsPath: string, value: string[] | undefined): Promise<void> => writeWorkspaceBoardEntries(folderUri(folderFsPath), value);

function activeManifest(): { fsPath: string; text: string } | undefined {
  const document = vscode.window.activeTextEditor?.document;
  if (!document || document.uri.scheme !== 'file' || nodePath.basename(document.uri.fsPath) !== BOARD_MANIFEST_FILE) {
    return undefined;
  }
  return { fsPath: document.uri.fsPath, text: document.getText() };
}

function createPorts(registry: BoardRegistry, log: { warn(message: string): void }): AddBoardPorts {
  return {
    activeManifest,
    listed: () => registry.list(),
    workspaceFolderOf: (fsPath) => vscode.workspace.getWorkspaceFolder(folderUri(fsPath))?.uri.fsPath,
    readBoardFolders: readBoardFoldersSetting,
    writeBoardFolders: writeBoardFoldersSetting,
    readWorkspaceBoards: (folder) => readWorkspaceBoardEntries(folderUri(folder)).filter((item): item is string => typeof item === 'string'),
    writeWorkspaceBoards,
    homeDir: () => os.homedir(),
    suggest: () => vscode.workspace.getConfiguration(CONFIG_SECTION).get<boolean>(SUGGEST_SETTING, true) !== false,
    disableSuggest: async () => {
      await vscode.workspace.getConfiguration(CONFIG_SECTION).update(SUGGEST_SETTING, false, vscode.ConfigurationTarget.Global);
    },
    setContextKey: (key, value) => vscode.commands.executeCommand('setContext', key, value),
    notify: (message, buttons) => vscode.window.showInformationMessage(message, ...buttons),
    pick: async (items) => (await vscode.window.showQuickPick([...items], { title: 'Add board to', placeHolder: 'Which list?' }))?.id,
    info: (message) => void vscode.window.showInformationMessage(message),
    error: (message) => void vscode.window.showErrorMessage(message),
    refreshRegistry: () => registry.refresh(),
    log,
  };
}

/** Where each board comes from, per list; the Boards view turns it into menu context. */
export interface BoardOriginSource {
  origin(entry: BoardEntry): BoardOrigin;
  readonly onDidChange: vscode.Event<void>;
}

function createOriginSource(globalStorage: vscode.Uri): BoardOriginSource & vscode.Disposable {
  const emitter = new vscode.EventEmitter<void>();
  const subscription = vscode.Disposable.from(
    emitter,
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(`${CONFIG_SECTION}.${BOARD_FOLDERS_SETTING}`) || event.affectsConfiguration(`${CONFIG_SECTION}.${WORKSPACE_BOARDS_SETTING}`)) {
        emitter.fire();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => emitter.fire()),
  );
  const globalBoardsFolder = vscode.Uri.joinPath(globalStorage, 'boards').fsPath;
  return {
    onDidChange: emitter.event,
    origin: (entry) =>
      boardOrigin({
        folder: entry.folder.fsPath,
        workspaceFolders: (vscode.workspace.workspaceFolders ?? []).map((folder) => ({
          fsPath: folder.uri.fsPath,
          entries: readWorkspaceBoardEntries(folder.uri).filter((item): item is string => typeof item === 'string'),
        })),
        boardFolders: readBoardFoldersSetting(),
        homeDir: os.homedir(),
        globalBoardsFolder,
      }),
    dispose: () => subscription.dispose(),
  };
}

export interface AddBoardRegistration {
  originSource: BoardOriginSource;
  /** Re-evaluate the offer; call once after the first registry scan. */
  start(): Promise<void>;
  disposables: vscode.Disposable[];
}

/** Wires the offer, the commands and the origin source. Disposal of `disposables` undoes everything. */
export function registerAddBoard(options: { registry: BoardRegistry; globalStorage: vscode.Uri; log: { warn(message: string): void } }): AddBoardRegistration {
  const { registry } = options;
  const controller = new AddBoardController(createPorts(registry, options.log));
  const originSource = createOriginSource(options.globalStorage);
  const evaluate = (): void => void controller.evaluate();
  const target = (argument: unknown): { folder: string; name: string } | undefined => {
    const key = boardKeyOf(argument);
    const entry = key === undefined ? undefined : registry.get(key);
    return entry ? { folder: entry.folder.fsPath, name: entry.name } : undefined;
  };
  const treeCommand = (id: string, action: (item: { folder: string; name: string }) => Promise<void>): vscode.Disposable =>
    vscode.commands.registerCommand(id, async (argument?: unknown) => {
      const item = target(argument);
      if (item) {
        await action(item);
      }
    });
  return {
    originSource,
    start: () => controller.evaluate(),
    disposables: [
      originSource,
      vscode.commands.registerCommand(ADD_BOARD_COMMAND, () => controller.addActiveBoard()),
      treeCommand(ADD_TO_THIS_WORKSPACE_COMMAND, (item) => controller.addToThisWorkspace(item)),
      treeCommand(REMOVE_FROM_THIS_WORKSPACE_COMMAND, (item) => controller.removeFromThisWorkspace(item)),
      treeCommand(ADD_TO_ALL_WORKSPACES_COMMAND, (item) => controller.addToAllWorkspaces(item)),
      treeCommand(REMOVE_FROM_ALL_WORKSPACES_COMMAND, (item) => controller.removeFromAllWorkspaces(item)),
      vscode.window.onDidChangeActiveTextEditor(evaluate),
      registry.onDidChange(evaluate),
      vscode.workspace.onDidSaveTextDocument((document) => {
        if (nodePath.basename(document.uri.fsPath) === BOARD_MANIFEST_FILE) {
          evaluate();
        }
      }),
    ],
  };
}
