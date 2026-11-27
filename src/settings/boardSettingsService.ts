// One job: the host-side API to board settings: effective values from declarations plus the store,
// validation of untrusted values, and the change event every live panel (and the settings page) hears.
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import {
  effectiveValue,
  usableStoredValue,
  validateSettingValue,
  type BoardSettingDeclaration,
  type BoardSettingValue,
} from '../board/boardSettings';
import { BridgeFailure } from '../bridge/protocol';
import { BoardSettingsStore, ownStoredValue, type SecretsPort } from './boardSettingsStore';

export interface SettingItem {
  declaration: BoardSettingDeclaration;
  /** A secret's value is always '' here; `secretIsSet` tells. */
  value: BoardSettingValue;
  /** No usable stored value: the declaration's default is in effect. */
  isDefault: boolean;
  secretIsSet?: boolean;
}

export interface SettingsChange {
  id: string;
  /** The new effective value. */
  value: BoardSettingValue;
}

export interface SettingsChangeEvent {
  boardId: string;
  changes: SettingsChange[];
  /** Who made the change (the bridge instance of a panel); undefined for the settings page. */
  origin?: unknown;
}

type EntryRef = Pick<BoardEntry, 'id' | 'key' | 'manifest'>;

/** Declarations come from the live entry, so a manifest edit takes effect on the next call. */
function declarationsOf(entry: EntryRef): readonly BoardSettingDeclaration[] {
  return entry.manifest?.manifest.settings ?? [];
}

function findDeclaration(entry: EntryRef, id: unknown): BoardSettingDeclaration {
  if (typeof id !== 'string') {
    throw new BridgeFailure('invalid-params', 'id must be a string');
  }
  const found = declarationsOf(entry).find((declaration) => declaration.id === id);
  if (!found) {
    throw new BridgeFailure('not-found', `This board has no setting "${id}".`);
  }
  return found;
}

export class BoardSettingsService implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<SettingsChangeEvent>();
  readonly onDidChange: vscode.Event<SettingsChangeEvent> = this.emitter.event;
  private readonly store: BoardSettingsStore;

  constructor(memento: Pick<vscode.Memento, 'get' | 'update'>, secrets: SecretsPort) {
    this.store = new BoardSettingsStore(memento, secrets);
  }

  dispose(): void {
    this.emitter.dispose();
  }

  /** For the settings page: declarations with values; a secret's value is never included. */
  async list(entry: EntryRef): Promise<SettingItem[]> {
    const record = await this.store.readRecord(entry);
    const items: SettingItem[] = [];
    for (const declaration of declarationsOf(entry)) {
      if (declaration.secret) {
        const secretIsSet = (await this.store.getSecret(entry, declaration.id)) !== undefined;
        items.push({ declaration, value: '', isDefault: !secretIsSet, secretIsSet });
        continue;
      }
      const stored = usableStoredValue(declaration, ownStoredValue(record, declaration.id));
      items.push({ declaration, value: stored ?? declaration.default, isDefault: stored === undefined });
    }
    return items;
  }

  /** For the owning board: every declared id with its effective value, secrets included. */
  async getAll(entry: EntryRef): Promise<Record<string, BoardSettingValue>> {
    const record = await this.store.readRecord(entry);
    const values: Record<string, BoardSettingValue> = Object.create(null);
    for (const declaration of declarationsOf(entry)) {
      values[declaration.id] = declaration.secret
        ? ((await this.store.getSecret(entry, declaration.id)) ?? '')
        : effectiveValue(declaration, ownStoredValue(record, declaration.id));
    }
    return values;
  }

  async get(entry: EntryRef, id: unknown): Promise<BoardSettingValue> {
    const declaration = findDeclaration(entry, id);
    if (declaration.secret) {
      return (await this.store.getSecret(entry, declaration.id)) ?? '';
    }
    const record = await this.store.readRecord(entry);
    return effectiveValue(declaration, ownStoredValue(record, declaration.id));
  }

  /** Validates, stores and fires only when the effective value changed. */
  async set(entry: EntryRef, id: unknown, value: unknown, origin?: unknown): Promise<void> {
    const declaration = findDeclaration(entry, id);
    const check = validateSettingValue(declaration, value);
    if (!check.ok) {
      throw new BridgeFailure(check.code, check.message);
    }
    if (declaration.secret) {
      const secret = check.value as string;
      const result = await this.store.writeSecret(entry, declaration.id, secret, (previous) => (previous ?? '') === secret);
      if (result.written) {
        this.fire(entry, [{ id: declaration.id, value: secret }], origin);
      }
      return;
    }
    const result = await this.store.writeValue(
      entry,
      declaration.id,
      check.value,
      (previous) => effectiveValue(declaration, previous) === check.value,
    );
    if (result.written) {
      this.fire(entry, [{ id: declaration.id, value: check.value }], origin);
    }
  }

  /**
   * One setting back to "follows the default", or (id undefined) all of the board's settings, secrets
   * included ("reset all" means defaults; the page confirms first).
   */
  async reset(entry: EntryRef, id: unknown, origin?: unknown): Promise<void> {
    const changes: SettingsChange[] = [];
    if (id !== undefined) {
      const declaration = findDeclaration(entry, id);
      const change = await this.resetOne(entry, declaration, undefined);
      if (change) {
        changes.push(change);
      }
    } else {
      const previousRecord = await this.store.clearRecord(entry);
      for (const declaration of declarationsOf(entry)) {
        const change = await this.resetOne(entry, declaration, previousRecord);
        if (change) {
          changes.push(change);
        }
      }
    }
    this.fire(entry, changes, origin);
  }

  /** With `cleared`, the record was already removed and `cleared` holds what it had. */
  private async resetOne(
    entry: EntryRef,
    declaration: BoardSettingDeclaration,
    cleared: Record<string, unknown> | undefined,
  ): Promise<SettingsChange | undefined> {
    if (declaration.secret) {
      const previous = await this.store.deleteSecret(entry, declaration.id);
      return previous !== undefined && previous !== declaration.default ? { id: declaration.id, value: declaration.default } : undefined;
    }
    const previous = cleared ? ownStoredValue(cleared, declaration.id) : await this.store.deleteValue(entry, declaration.id);
    return effectiveValue(declaration, previous) !== declaration.default ? { id: declaration.id, value: declaration.default } : undefined;
  }

  private fire(entry: EntryRef, changes: SettingsChange[], origin: unknown): void {
    if (changes.length > 0) {
      this.emitter.fire({ boardId: entry.id, changes, origin });
    }
  }
}
