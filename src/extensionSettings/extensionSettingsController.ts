// One job: the single extension Settings panel. It owns the panel lifecycle, validates every page message, runs the fixed
// host action for it and keeps the page current. `vscode` types only: the panel, the settings, the dialogs and the setup
// flow are injected (see `extensionSettingsPorts.ts`).
import type * as vscode from 'vscode';
import { ownedAssociations, removeAssociation, type AssociationSettingsStore } from '../associations/editorAssociationsSettings';
import type { BoardRegistry } from '../board/boardRegistry';
import type { McpServerHandle } from '../mcp/mcpServerController';
import type { ClaudeRegistration } from '../mcp/setup/claudeRegistration';
import type { SetupPickItem } from '../mcp/setup/setupMcpFlow';
import { addBoardFolder, removeBoardFolder } from './boardFoldersSettings';
import { buildExtensionSettingsState } from './pageModel';
import { relativeToFolder, addWorkspaceBoard, removeWorkspaceBoard } from './workspaceBoardsSettings';
import { parsePageCommand, type HostMessage, type PageCommand } from './pageProtocol';

/** What the controller needs from the panel. */
export interface ExtensionSettingsPage {
  reveal(): void;
  /** Posts to the page; resolves false when it is not live (hidden pages drop messages). */
  post(message: HostMessage): PromiseLike<boolean>;
  readonly onMessage: vscode.Event<unknown>;
  readonly onDispose: vscode.Event<void>;
  dispose(): void;
}

/** The This Workspace list, per workspace folder (folders are identified by their URI string). */
export interface WorkspaceBoardsPorts {
  folders(): readonly { id: string; name: string; path: string; canEdit: boolean }[];
  read(folderId: string): string[];
  /** Writes the folder's list; undefined removes the key. */
  write(folderId: string, value: string[] | undefined): PromiseLike<void>;
  /** A folder picker opened at the workspace folder; the picked local path, or undefined when cancelled. */
  pick(folderId: string): PromiseLike<string | undefined>;
  isTrusted(): boolean;
  /** A message to the user (the page would wipe its own message on re-render). */
  warn(message: string): void;
  info(message: string): void;
}

export interface ExtensionSettingsPorts {
  workspaceBoards: WorkspaceBoardsPorts;
  createPanel(): ExtensionSettingsPage;
  isMcpEnabled(): boolean;
  /** Writes the application-scoped setting (user settings). */
  setMcpEnabled(enabled: boolean): PromiseLike<void>;
  readBoardFolders(): string[];
  /** Writes the machine-scoped setting (user settings, never the workspace); undefined restores the default. */
  writeBoardFolders(value: string[] | undefined): PromiseLike<void>;
  /** A folder picker; the chosen local folder's path, or undefined when cancelled. */
  pickFolder(): PromiseLike<string | undefined>;
  homeDir(): string;
  remoteName(): string | undefined;
  bridge(): PromiseLike<{ path: string; installed: boolean }>;
  readClaude(): PromiseLike<ClaudeRegistration>;
  /** Runs one setup action; true when it was carried out (false after a refusal that was already reported). */
  runSetup(id: SetupPickItem['id']): PromiseLike<boolean>;
  openVsCodeSettings(): PromiseLike<unknown>;
  /** Fires when `persephoneBoards.mcp.enabled`, `.boardFolders` or `.editorAssociations` change. */
  onDidChangeSettings(listener: () => void): vscode.Disposable;
  schedule(callback: () => void, delayMs: number): vscode.Disposable;
}

export interface ExtensionSettingsControllerOptions {
  registry: Pick<BoardRegistry, 'list' | 'onDidChange'>;
  mcp: Pick<McpServerHandle, 'status' | 'onDidChangeStatus'>;
  associationStore: AssociationSettingsStore;
  ports: ExtensionSettingsPorts;
  log: { warn(message: string): void };
  /** Delay before re-reading the Claude registration after the terminal setup (the command runs asynchronously). */
  recheckDelayMs?: number;
}

interface PanelRecord {
  page: ExtensionSettingsPage;
  generation: number;
  disposed: boolean;
  subscriptions: vscode.Disposable[];
}

export const GENERIC_ERROR_MESSAGE = 'Something went wrong. See the Persephone Boards output for details.';

const SETUP_COMMANDS: Partial<Record<PageCommand['type'], SetupPickItem['id']>> = {
  setupClaudeCode: 'claudeTerminal',
  copyClaudeCommand: 'claudeCopy',
  copyCodexConfig: 'codexCopy',
  copyJson: 'jsonCopy',
};

export class ExtensionSettingsController implements vscode.Disposable {
  private record: PanelRecord | undefined;
  private claude: ClaudeRegistration = { state: 'unknown', reason: 'Not checked yet.' };
  private readonly subscriptions: vscode.Disposable[];
  private readonly timers = new Set<vscode.Disposable>();

  constructor(private readonly options: ExtensionSettingsControllerOptions) {
    const { registry, mcp, ports } = options;
    this.subscriptions = [
      mcp.onDidChangeStatus(() => this.refresh()),
      registry.onDidChange(() => this.refresh()),
      ports.onDidChangeSettings(() => this.refresh()),
    ];
  }

  /** Opens the page, or reveals the one that exists. */
  open(): void {
    if (this.record) {
      this.record.page.reveal();
      return;
    }
    const page = this.options.ports.createPanel();
    const record: PanelRecord = { page, generation: 0, disposed: false, subscriptions: [] };
    record.subscriptions.push(
      page.onMessage((raw) => void this.handle(record, raw)),
      page.onDispose(() => this.release(record)),
    );
    this.record = record;
  }

  /** Whether the page is open (tests). */
  get isOpen(): boolean {
    return this.record !== undefined;
  }

  dispose(): void {
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    for (const timer of this.timers) {
      timer.dispose();
    }
    this.timers.clear();
    const record = this.record;
    if (record) {
      this.release(record);
      record.page.dispose();
    }
  }

  private release(record: PanelRecord): void {
    if (record.disposed) {
      return;
    }
    record.disposed = true;
    for (const subscription of record.subscriptions) {
      subscription.dispose();
    }
    if (this.record === record) {
      this.record = undefined;
    }
  }

  private refresh(): void {
    if (this.record) {
      void this.render(this.record);
    }
  }

  private async refreshClaude(): Promise<void> {
    try {
      this.claude = await this.options.ports.readClaude();
    } catch (error) {
      this.options.log.warn(`Settings page: the Claude Code check failed: ${describeError(error)}`);
      this.claude = { state: 'unknown', reason: 'The check failed.' };
    }
  }

  /** Posts the full state. Only the latest render posts; never throws. */
  private async render(record: PanelRecord): Promise<void> {
    const generation = ++record.generation;
    try {
      const { registry, mcp, ports, associationStore } = this.options;
      const bridge = await ports.bridge();
      if (generation !== record.generation || record.disposed) {
        return;
      }
      const boards = registry.list();
      const message: HostMessage = {
        type: 'state',
        state: buildExtensionSettingsState({
          mcpEnabled: ports.isMcpEnabled(),
          status: mcp.status(),
          bridge,
          claude: this.claude,
          remote: ports.remoteName(),
          folders: ports.readBoardFolders(),
          workspaceFolders: ports.workspaceBoards.folders().map((folder) => ({ ...folder, entries: ports.workspaceBoards.read(folder.id) })),
          workspaceTrusted: ports.workspaceBoards.isTrusted(),
          associations: ownedAssociations(associationStore),
          boardNameOf: (boardId) => boards.find((entry) => entry.id === boardId)?.name,
        }),
      };
      await record.page.post(message);
    } catch (error) {
      this.options.log.warn(`Settings page render failed: ${describeError(error)}`);
      if (generation === record.generation && !record.disposed) {
        await record.page.post({ type: 'pageError', message: GENERIC_ERROR_MESSAGE });
      }
    }
  }

  private async handle(record: PanelRecord, raw: unknown): Promise<void> {
    const command = parsePageCommand(raw);
    if (!command) {
      this.options.log.warn('Settings page: ignored an invalid message');
      return;
    }
    if (command.type === 'ready') {
      // The page re-posts `ready` whenever it is shown: the Claude file has no watcher, so re-read it here.
      await this.refreshClaude();
      await this.render(record);
      return;
    }
    let failure: HostMessage | undefined;
    try {
      await this.run(command);
    } catch (error) {
      this.options.log.warn(`Settings page command "${command.type}" failed: ${describeError(error)}`);
      failure = { type: 'pageError', message: GENERIC_ERROR_MESSAGE };
    }
    await this.render(record);
    if (failure && !record.disposed) {
      await record.page.post(failure);
    }
  }

  private async run(command: PageCommand): Promise<void> {
    const { ports, associationStore } = this.options;
    const setupId = SETUP_COMMANDS[command.type];
    if (setupId !== undefined) {
      if (ports.remoteName() !== undefined) {
        return;
      }
      const done = await ports.runSetup(setupId);
      if (done && setupId === 'claudeTerminal') {
        this.scheduleRecheck();
      }
      return;
    }
    switch (command.type) {
      case 'setMcpEnabled':
        await ports.setMcpEnabled(command.enabled);
        return;
      case 'recheckClaude':
        await this.refreshClaude();
        return;
      case 'addBoardFolder': {
        const picked = await ports.pickFolder();
        if (picked === undefined) {
          return;
        }
        const next = addBoardFolder(ports.readBoardFolders(), picked, ports.homeDir());
        if (next !== undefined) {
          await ports.writeBoardFolders(next);
        }
        return;
      }
      case 'removeBoardFolder': {
        const list = ports.readBoardFolders();
        if (list.includes(command.value)) {
          await ports.writeBoardFolders(removeBoardFolder(list, command.value));
        }
        return;
      }
      case 'addWorkspaceBoard': {
        const wb = ports.workspaceBoards;
        const folder = wb.folders().find((candidate) => candidate.id === command.folderId);
        if (!folder?.canEdit) {
          this.options.log.warn('Settings page: ignored a workspace board command for an unknown or read-only folder');
          return;
        }
        const picked = await wb.pick(folder.id);
        if (picked === undefined) {
          return;
        }
        const relative = relativeToFolder(folder.path, picked);
        if (relative === undefined || relative === '.') {
          wb.warn(`Pick a folder inside ${folder.name}. A workspace board list can only point inside the workspace folder.`);
          return;
        }
        const next = addWorkspaceBoard(wb.read(folder.id), relative);
        if (next === undefined) {
          wb.info('Already listed.');
          return;
        }
        await wb.write(folder.id, next);
        return;
      }
      case 'removeWorkspaceBoard': {
        const wb = ports.workspaceBoards;
        const folder = wb.folders().find((candidate) => candidate.id === command.folderId);
        if (!folder?.canEdit) {
          this.options.log.warn('Settings page: ignored a workspace board command for an unknown or read-only folder');
          return;
        }
        const list = wb.read(folder.id);
        if (list.includes(command.value)) {
          await wb.write(folder.id, removeWorkspaceBoard(list, command.value));
        }
        return;
      }
      case 'removeAssociation':
        // Only an association the page could have listed; the shared rules decide what is removed.
        if (ownedAssociations(associationStore).some((owned) => owned.mask === command.mask && owned.target === command.target)) {
          await removeAssociation(associationStore, { mask: command.mask, target: command.target });
        }
        return;
      case 'openVsCodeSettings':
        await ports.openVsCodeSettings();
        return;
      default:
        return;
    }
  }

  private scheduleRecheck(): void {
    const timer = this.options.ports.schedule(() => {
      this.timers.delete(timer);
      void this.refreshClaude().then(() => this.refresh());
    }, this.options.recheckDelayMs ?? 4000);
    this.timers.add(timer);
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
