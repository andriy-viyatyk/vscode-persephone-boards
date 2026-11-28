// One job: one Board Settings panel per board place. It owns the panel lifecycle, validates every page
// message, runs the fixed host action for it and keeps the page current. `vscode` types only: the panel,
// the commands and the dialogs are injected (see `settingsPagePorts.ts`).
import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BoardRegistry } from '../board/boardRegistry';
import { BridgeFailure } from '../bridge/protocol';
import type { LivePanelRegistry } from '../host/livePanelRegistry';
import { grantKeyFor, type ListedGrant } from '../permissions/grantStore';
import type { PermissionService } from '../permissions/permissionService';
import { sanitizeForPrompt } from '../permissions/trustPromptText';
import type { BoardSettingsService } from '../settings/boardSettingsService';
import { buildPageState } from './pageModel';
import { parsePageCommand, type HostMessage, type PageCommand } from './pageProtocol';

/** What the controller needs from a settings panel. */
export interface PageHandle {
  setTitle(title: string): void;
  reveal(): void;
  /** Posts to the page; resolves false when it is not live (hidden pages drop messages). */
  post(message: HostMessage): PromiseLike<boolean>;
  readonly onMessage: vscode.Event<unknown>;
  readonly onDispose: vscode.Event<void>;
  dispose(): void;
}

export interface SettingsPagePorts {
  createPanel(options: { title: string; entry: BoardEntry; beside: boolean }): PageHandle;
  executeCommand(command: string, ...args: unknown[]): PromiseLike<unknown>;
  /** Modal confirmation that the board's settings will be cleared. */
  confirmResetAll(entry: BoardEntry): PromiseLike<boolean>;
  openManifest(entry: BoardEntry): PromiseLike<unknown>;
  /** A folder picker; the chosen `file:` folder's path, or undefined when cancelled or not a local folder. */
  pickFolder(entry: BoardEntry): PromiseLike<string | undefined>;
  isTrusted(): boolean;
}

export interface SettingsPageControllerOptions {
  registry: Pick<BoardRegistry, 'get' | 'onDidChange'>;
  settings: Pick<BoardSettingsService, 'list' | 'set' | 'reset' | 'onDidChange'>;
  permissions: Pick<PermissionService, 'effective' | 'reset' | 'ensure' | 'listGrants' | 'onDidChange'>;
  livePanels: Pick<LivePanelRegistry, 'reloadWhere'>;
  ports: SettingsPagePorts;
  log: { warn(message: string): void };
}

interface PanelRecord {
  key: string;
  page: PageHandle;
  generation: number;
  disposed: boolean;
  subscriptions: vscode.Disposable[];
}

export const GENERIC_ERROR_MESSAGE = 'Something went wrong. See the Persephone Boards output for details.';

export function pageTitleOf(entry: Pick<BoardEntry, 'name'>): string {
  return `Settings: ${sanitizeForPrompt(entry.name, 80) || 'Board'}`;
}

export class SettingsPageController implements vscode.Disposable {
  private readonly records = new Map<string, PanelRecord>();
  private readonly subscriptions: vscode.Disposable[];

  constructor(private readonly options: SettingsPageControllerOptions) {
    const { registry, settings, permissions } = options;
    this.subscriptions = [
      registry.onDidChange(() => this.refreshWhere(() => true)),
      // The event carries values for the owning board: never use them here, re-read the list.
      settings.onDidChange((event) => this.refreshWhere((entry) => entry?.id === event.boardId)),
      permissions.onDidChange((change) => this.refreshWhere((entry) => entry !== undefined && change.matches(entry))),
    ];
  }

  /** Opens the board's page, or reveals the one that exists. */
  async open(entry: BoardEntry, options: { beside?: boolean } = {}): Promise<void> {
    const existing = this.records.get(entry.key);
    if (existing) {
      existing.page.reveal();
      return;
    }
    const page = this.options.ports.createPanel({ title: pageTitleOf(entry), entry, beside: options.beside === true });
    const record: PanelRecord = { key: entry.key, page, generation: 0, disposed: false, subscriptions: [] };
    record.subscriptions.push(
      page.onMessage((raw) => void this.handle(record, raw)),
      page.onDispose(() => this.release(record)),
    );
    this.records.set(entry.key, record);
  }

  /** Number of open pages (tests). */
  get size(): number {
    return this.records.size;
  }

  dispose(): void {
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    for (const record of [...this.records.values()]) {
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
    if (this.records.get(record.key) === record) {
      this.records.delete(record.key);
    }
  }

  private refreshWhere(predicate: (entry: BoardEntry | undefined) => boolean): void {
    for (const record of [...this.records.values()]) {
      if (predicate(this.options.registry.get(record.key))) {
        void this.render(record);
      }
    }
  }

  /** Posts the full state. Only the latest render of a panel posts; never throws. */
  private async render(record: PanelRecord): Promise<void> {
    const generation = ++record.generation;
    try {
      const { registry, settings, permissions, ports } = this.options;
      const entry = registry.get(record.key);
      let message: HostMessage;
      if (!entry) {
        message = { type: 'state', state: { kind: 'missing' } };
      } else {
        const items = entry.status === 'ok' ? await settings.list(entry) : [];
        const grantKey = grantKeyFor(entry);
        const stored: ListedGrant | undefined = permissions.listGrants().find((grant) => grant.grantKey === grantKey);
        message = {
          type: 'state',
          state: buildPageState({ entry, settings: items, grant: permissions.effective(entry), record: stored, workspaceTrusted: ports.isTrusted() }),
        };
        if (generation === record.generation && !record.disposed) {
          record.page.setTitle(pageTitleOf(entry));
        }
      }
      if (generation !== record.generation || record.disposed) {
        return;
      }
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
      await this.render(record);
      return;
    }
    // Identity is the panel's key, never anything the page sent; a vanished board ignores the command.
    const entry = this.options.registry.get(record.key);
    if (!entry) {
      return;
    }
    let failure: HostMessage | undefined;
    try {
      await this.run(command, entry);
    } catch (error) {
      failure = this.failureMessage(command, error);
    }
    await this.render(record);
    if (failure && !record.disposed) {
      await record.page.post(failure);
    }
  }

  private failureMessage(command: PageCommand, error: unknown): HostMessage {
    if (error instanceof BridgeFailure && (command.type === 'setSetting' || command.type === 'resetSetting' || command.type === 'pickFolder')) {
      return { type: 'settingError', id: command.id, message: error.message };
    }
    this.options.log.warn(`Settings page command "${command.type}" failed: ${describeError(error)}`);
    return { type: 'pageError', message: GENERIC_ERROR_MESSAGE };
  }

  private async run(command: PageCommand, entry: BoardEntry): Promise<void> {
    const { settings, permissions, livePanels, ports } = this.options;
    switch (command.type) {
      case 'setSetting':
        // No origin: every live panel of the board hears the change.
        await settings.set(entry, command.id, command.value);
        return;
      case 'resetSetting':
        await settings.reset(entry, command.id);
        return;
      case 'pickFolder': {
        // Only a declared folderPath string setting may be filled from the picker.
        const declaration = entry.manifest?.manifest.settings.find((item) => item.id === command.id);
        if (declaration?.type !== 'string' || declaration.format !== 'folderPath') {
          return;
        }
        const folder = await ports.pickFolder(entry);
        if (folder !== undefined) {
          await settings.set(entry, command.id, folder);
        }
        return;
      }
      case 'resetAllSettings':
        if (await ports.confirmResetAll(entry)) {
          await settings.reset(entry, undefined);
        }
        return;
      case 'revokePermissions':
        if (permissions.effective(entry).state !== 'restricted') {
          await permissions.reset(entry);
        }
        return;
      case 'askAgain': {
        await permissions.ensure(entry, 'ask-again');
        if (permissions.effective(entry).state === 'granted') {
          // The service fires without a reload mode here (the open path loads anyway); this page has no load.
          const grantKey = grantKeyFor(entry);
          await livePanels.reloadWhere((candidate) => grantKeyFor(candidate) === grantKey, 'silent');
        }
        return;
      }
      case 'revealFolder':
        await ports.executeCommand('revealFileInOS', entry.folder);
        return;
      case 'openManifest':
        await ports.openManifest(entry);
        return;
      case 'manageTrust':
        await ports.executeCommand('workbench.trust.manage');
        return;
      case 'ready':
        return;
    }
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
