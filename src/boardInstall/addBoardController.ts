// One job: offer to add a board folder that is not listed yet, and add / remove boards in the two lists (This Workspace =
// `persephoneBoards.workspaceBoards`, All Workspaces = `persephoneBoards.boardFolders`). Nothing is copied. Pure core with
// injected ports (no `vscode` runtime import); the VS Code side is `addBoardVsCode.ts`.
import * as nodePath from 'node:path';
import { boardDisplayName, boardManifestCompatibility, boardStableIdentity, parseBoardManifestText } from '../board/boardManifest';
import { isBoardInstalled, type ListedBoard } from '../board/boardInstallState';
import { addBoardFolder, boardFolderKey, findOwnFolderEntry, removeBoardFolder } from '../extensionSettings/boardFoldersSettings';
import { addWorkspaceBoard, findWorkspaceEntry, relativeToFolder, removeWorkspaceBoard } from '../extensionSettings/workspaceBoardsSettings';

export const ACTIVE_MANIFEST_NOT_INSTALLED_KEY = 'persephoneBoards.activeManifestNotInstalled';

export const ADD_TO_THIS_WORKSPACE = 'Add to This Workspace';
export const ADD_FOR_ALL_WORKSPACES = 'Add for All Workspaces';
export const DONT_ASK_AGAIN = "Don't Ask Again";

export type ListChoice = 'workspace' | 'all';

/** A board named by its folder (the Boards view passes the registry entry's folder and name). */
export interface BoardTarget {
  folder: string;
  name: string;
}

export interface AddBoardPorts {
  /** The active editor's file when it is a local `board-manifest.json`; undefined otherwise. */
  activeManifest(): { fsPath: string; text: string } | undefined;
  listed(): readonly ListedBoard[];
  /** The workspace folder (its path) that contains `fsPath`, if any. */
  workspaceFolderOf(fsPath: string): string | undefined;
  readBoardFolders(): string[];
  /** User settings; undefined restores the default. */
  writeBoardFolders(value: string[] | undefined): PromiseLike<void>;
  /** The folder's own `workspaceBoards` value. */
  readWorkspaceBoards(folderFsPath: string): string[];
  /** That folder's `.vscode/settings.json` (`WorkspaceFolder` target); undefined removes the key. */
  writeWorkspaceBoards(folderFsPath: string, value: string[] | undefined): PromiseLike<void>;
  homeDir(): string;
  suggest(): boolean;
  /** Writes `persephoneBoards.suggestAddingBoards` = false (user settings). */
  disableSuggest(): PromiseLike<void>;
  setContextKey(key: string, value: boolean): PromiseLike<unknown> | void;
  /** Shows a notification with buttons; resolves to the clicked button or undefined (dismissed). */
  notify(message: string, buttons: readonly string[]): PromiseLike<string | undefined>;
  pick(items: readonly { id: ListChoice; label: string; description: string }[]): PromiseLike<ListChoice | undefined>;
  info(message: string): void;
  error(message: string): void;
  refreshRegistry(): PromiseLike<void>;
  log: { warn(message: string): void };
}

interface ValidManifest {
  folder: string;
  name: string;
  key: string;
}

export class AddBoardController {
  private readonly asked = new Set<string>();
  private generation = 0;

  constructor(private readonly ports: AddBoardPorts) {}

  /** Context key and, for a new offer, the notification (not awaited). Call on every relevant change. */
  async evaluate(): Promise<void> {
    const generation = ++this.generation;
    this.forgetInstalled();
    const manifest = this.validActiveManifest();
    const notInstalled = manifest !== undefined && !this.isInstalled(manifest);
    if (generation !== this.generation) {
      return;
    }
    await this.ports.setContextKey(ACTIVE_MANIFEST_NOT_INSTALLED_KEY, notInstalled);
    if (!manifest || !notInstalled || !this.ports.suggest() || this.asked.has(manifest.key)) {
      return;
    }
    this.asked.add(manifest.key);
    void this.offer(manifest);
  }

  /** The palette / editor-title command: acts on the active manifest, asking which list when both apply. */
  async addActiveBoard(): Promise<void> {
    const manifest = this.validActiveManifest();
    if (!manifest) {
      this.ports.info('Open a valid board-manifest.json to add its board.');
      return;
    }
    const inside = this.ports.workspaceFolderOf(manifest.folder) !== undefined;
    let choice: ListChoice | undefined = 'all';
    if (inside) {
      choice = await this.ports.pick([
        { id: 'workspace', label: 'This Workspace', description: 'Only this workspace; saved in .vscode/settings.json (can be committed)' },
        { id: 'all', label: 'All Workspaces', description: 'Every workspace on this machine; saved in your user settings' },
      ]);
    }
    if (choice === 'workspace') {
      await this.addToThisWorkspace(manifest);
    } else if (choice === 'all') {
      await this.addToAllWorkspaces(manifest);
    }
  }

  async addToThisWorkspace(target: BoardTarget): Promise<void> {
    const workspaceFolder = this.ports.workspaceFolderOf(target.folder);
    const relative = workspaceFolder === undefined ? undefined : relativeToFolder(workspaceFolder, target.folder);
    if (workspaceFolder === undefined || relative === undefined) {
      this.ports.error(`"${target.name}" is not inside a workspace folder, so it cannot be added to This Workspace.`);
      return;
    }
    const list = this.ports.readWorkspaceBoards(workspaceFolder);
    if (findWorkspaceEntry(list, relative) !== undefined) {
      this.ports.info(`"${target.name}" is already in This Workspace.`);
      return;
    }
    const next = addWorkspaceBoard(list, relative);
    if (!next) {
      this.ports.error(`Cannot add "${relative}" to This Workspace.`);
      return;
    }
    await this.write(`Added "${target.name}" to This Workspace.`, () => this.ports.writeWorkspaceBoards(workspaceFolder, next));
  }

  async addToAllWorkspaces(target: BoardTarget): Promise<void> {
    const home = this.ports.homeDir();
    const list = this.ports.readBoardFolders();
    if (findOwnFolderEntry(list, target.folder, home) !== undefined) {
      this.ports.info(`"${target.name}" is already in All Workspaces.`);
      return;
    }
    const next = addBoardFolder(list, target.folder, home);
    if (!next) {
      this.ports.error(`Cannot add "${target.folder}" to All Workspaces.`);
      return;
    }
    await this.write(`Added "${target.name}" to All Workspaces.`, () => this.ports.writeBoardFolders(next));
  }

  async removeFromThisWorkspace(target: BoardTarget): Promise<void> {
    const workspaceFolder = this.ports.workspaceFolderOf(target.folder);
    const relative = workspaceFolder === undefined ? undefined : relativeToFolder(workspaceFolder, target.folder);
    const entry = workspaceFolder === undefined || relative === undefined ? undefined : findWorkspaceEntry(this.ports.readWorkspaceBoards(workspaceFolder), relative);
    if (workspaceFolder === undefined || entry === undefined) {
      this.ports.info(`"${target.name}" is not listed in This Workspace.`);
      return;
    }
    const next = removeWorkspaceBoard(this.ports.readWorkspaceBoards(workspaceFolder), entry);
    await this.write(`Removed "${target.name}" from This Workspace.`, () => this.ports.writeWorkspaceBoards(workspaceFolder, next));
  }

  async removeFromAllWorkspaces(target: BoardTarget): Promise<void> {
    const list = this.ports.readBoardFolders();
    const entry = findOwnFolderEntry(list, target.folder, this.ports.homeDir());
    if (entry === undefined) {
      this.ports.info(`"${target.name}" is not listed in All Workspaces.`);
      return;
    }
    await this.write(`Removed "${target.name}" from All Workspaces.`, () => this.ports.writeBoardFolders(removeBoardFolder(list, entry)));
  }

  private async write(done: string, action: () => PromiseLike<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      this.ports.error(`Could not update the setting: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    await this.ports.refreshRegistry();
    this.ports.info(done);
    await this.evaluate();
  }

  private async offer(manifest: ValidManifest): Promise<void> {
    const buttons = this.ports.workspaceFolderOf(manifest.folder) !== undefined ? [ADD_TO_THIS_WORKSPACE, ADD_FOR_ALL_WORKSPACES, DONT_ASK_AGAIN] : [ADD_FOR_ALL_WORKSPACES, DONT_ASK_AGAIN];
    let answer: string | undefined;
    try {
      answer = await this.ports.notify(`"${manifest.name}" is a Persephone board. Add it to VS Code?`, buttons);
    } catch (error) {
      this.ports.log.warn(`Add board offer failed: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (answer === ADD_TO_THIS_WORKSPACE) {
      await this.addToThisWorkspace(manifest);
    } else if (answer === ADD_FOR_ALL_WORKSPACES) {
      await this.addToAllWorkspaces(manifest);
    } else if (answer === DONT_ASK_AGAIN) {
      try {
        await this.ports.disableSuggest();
      } catch (error) {
        this.ports.error(`Could not update the setting: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /**
   * The session limit is "do not ask twice while it stays uninstalled": a folder that is listed now is forgotten, so after it
   * is removed from a list the offer comes again.
   */
  private forgetInstalled(): void {
    if (this.asked.size === 0) {
      return;
    }
    const listed = this.ports.listed();
    for (const key of [...this.asked]) {
      if (isBoardInstalled({ folderKey: key }, listed)) {
        this.asked.delete(key);
      }
    }
  }

  private isInstalled(manifest: ValidManifest & { identity?: string }): boolean {
    return isBoardInstalled({ folderKey: manifest.key, identity: manifest.identity }, this.ports.listed());
  }

  /** The active manifest when it parses and is compatible (invalid and incompatible ones are never offered). */
  private validActiveManifest(): (ValidManifest & { identity?: string }) | undefined {
    const active = this.ports.activeManifest();
    if (!active) {
      return undefined;
    }
    const parsed = parseBoardManifestText(active.text);
    if (!parsed || !boardManifestCompatibility(parsed.manifest).compatible) {
      return undefined;
    }
    const folder = nodePath.dirname(active.fsPath);
    const key = boardFolderKey(folder, this.ports.homeDir());
    if (key === undefined) {
      return undefined;
    }
    return { folder, key, name: boardDisplayName(parsed.manifest, nodePath.basename(folder)), identity: boardStableIdentity(parsed.manifest) };
  }
}
