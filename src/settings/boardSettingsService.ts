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
import { BoardSettingsStore, ownStoredValue } from './boardSettingsStore';

export interface SettingItem {
  declaration: BoardSettingDeclaration;
  value: BoardSettingValue;
  /** No usable stored value: the declaration's default is in effect. */
  isDefault: boolean;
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

  constructor(memento: Pick<vscode.Memento, 'get' | 'update'>) {
    this.store = new BoardSettingsStore(memento);
  }

  dispose(): void {
    this.emitter.dispose();
  }

  /** For the settings page: declarations with values. */
  async list(entry: EntryRef): Promise<SettingItem[]> {
    const record = await this.store.readRecord(entry);
    const items: SettingItem[] = [];
    for (const declaration of declarationsOf(entry)) {
      const stored = usableStoredValue(declaration, ownStoredValue(record, declaration.id));
      items.push({ declaration, value: stored ?? declaration.default, isDefault: stored === undefined });
    }
    return items;
  }

  /** For the owning board: every declared id with its effective value. */
  async getAll(entry: EntryRef): Promise<Record<string, BoardSettingValue>> {
    const record = await this.store.readRecord(entry);
    const values: Record<string, BoardSettingValue> = Object.create(null);
    for (const declaration of declarationsOf(entry)) {
      values[declaration.id] = effectiveValue(declaration, ownStoredValue(record, declaration.id));
    }
    return values;
  }

  /** The stored value as written (`undefined` when never set): `persephone.settings.get` must tell "unset" from "stale". */
  async readStored(entry: EntryRef, id: string): Promise<unknown> {
    return ownStoredValue(await this.store.readRecord(entry), id);
  }

  async get(entry: EntryRef, id: unknown): Promise<BoardSettingValue> {
    const declaration = findDeclaration(entry, id);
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
   * One setting back to "follows the default", or (id undefined) all of the board's settings
   * ("reset all" means defaults; the page confirms first).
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
    const previous = cleared ? ownStoredValue(cleared, declaration.id) : await this.store.deleteValue(entry, declaration.id);
    return effectiveValue(declaration, previous) !== declaration.default ? { id: declaration.id, value: declaration.default } : undefined;
  }

  private fire(entry: EntryRef, changes: SettingsChange[], origin: unknown): void {
    if (changes.length > 0) {
      this.emitter.fire({ boardId: entry.id, changes, origin });
    }
  }
}
