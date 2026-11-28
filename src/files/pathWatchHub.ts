// One panel's `persephone.watch` subscriptions: a port of Persephone's `rpc/watch.ts:18-232`. Validation in
// Persephone's order, target resolution (including the hosted-document branch under `fileSystem: false`), a cap of 64,
// debounced batches with one entry per path, a live re-check of the grant on every flush and `ended` batches.
// The file system event source is a port (`watcherSource.ts` is the VS Code one). No `vscode` import.
import * as nodeFs from 'node:fs/promises';
import { BridgeFailure, PERSEPHONE_WATCH_EVENT, type PathWatchBatch } from '../bridge/protocol';
import type { PathPlatform } from '../fs/boardPaths';
import { WatchBatcher, type BatchTimers, type ChangeKind } from '../fs/watchBatcher';
import type { EffectiveGrant } from '../permissions/effectiveGrant';
import type { BoardFileAccess, StatLike } from './boardFileAccess';
import { coded, errorMessage } from './fileErrors';
import { DEFAULT_WATCH_DEBOUNCE_MS, MAX_BOARD_WATCHES, MAX_WATCH_BATCH_CHANGES } from './fileLimits';
import { comparePathKey, isPathInside, pathModule } from './pathRules';

export interface WatcherSource {
  /** Watches `folder` (direct children, or everything below when `recursive`); `onEvent` gets absolute paths. */
  watch(folder: string, recursive: boolean, onEvent: (path: string, kind: ChangeKind) => void): { dispose(): void };
}

export interface PathWatchHubDeps {
  access: BoardFileAccess;
  grant(): EffectiveGrant;
  source: WatcherSource;
  timers: BatchTimers;
  platform: PathPlatform;
  post(event: string, data: unknown): void;
  stat?(path: string): Promise<StatLike>;
  log?: { warn(message: string): void };
}

type WatchKind = 'file' | 'folder';

interface Target {
  path: string;
  kind: WatchKind;
  intent: 'read' | 'list';
}

interface WatchRecord {
  id: number;
  requestedPath: string;
  target: Target;
  recursive: boolean;
  batcher: WatchBatcher;
  subscription: { dispose(): void };
  ended: boolean;
}

const NOT_AUTHORIZED = 'The board is not authorized to watch this path.';

function errnoCode(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}

function watchAuthorizationError(error: unknown): Error {
  return errnoCode(error) === 'ENOENT'
    ? coded('not-found', 'The watch target does not exist.')
    : coded('permission-denied', NOT_AUTHORIZED);
}

function isPlainObject(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function validateWatchOptions(value: unknown): { recursive: boolean; debounceMs: number } {
  if (value !== undefined && !isPlainObject(value)) {
    throw coded('invalid-argument', 'Watch options must be a plain object.');
  }
  const options = (value ?? {}) as { recursive?: unknown; debounceMs?: unknown };
  if (options.recursive !== undefined && typeof options.recursive !== 'boolean') {
    throw coded('invalid-argument', 'Watch recursive must be a boolean.');
  }
  const debounce = options.debounceMs;
  if (debounce !== undefined && (typeof debounce !== 'number' || !Number.isInteger(debounce) || debounce < 50 || debounce > 60_000)) {
    throw coded('invalid-argument', 'Watch debounceMs must be an integer from 50 to 60000.');
  }
  return { recursive: options.recursive ?? false, debounceMs: debounce ?? DEFAULT_WATCH_DEBOUNCE_MS };
}

export class PathWatchHub {
  private readonly records = new Map<number, WatchRecord>();
  private pending = 0;
  private disposed = false;

  constructor(private readonly deps: PathWatchHubDeps) {}

  get size(): number {
    return this.records.size;
  }

  async watch(watchId: unknown, requestedPath: unknown, rawOptions: unknown): Promise<void> {
    if (typeof watchId !== 'number' || !Number.isSafeInteger(watchId) || watchId <= 0) {
      throw coded('invalid-argument', 'Watch id must be a positive integer.');
    }
    if (typeof requestedPath !== 'string' || requestedPath.trim().length === 0) {
      throw coded('invalid-argument', 'A non-empty watch path is required.');
    }
    const options = validateWatchOptions(rawOptions);
    if (this.records.has(watchId)) {
      throw coded('invalid-argument', 'This watch id is already in use.');
    }
    if (this.records.size + this.pending >= MAX_BOARD_WATCHES) {
      throw coded('too-many-watches', 'A board can have at most 64 live watches.');
    }
    this.pending += 1;
    try {
      let target: Target;
      try {
        target = await this.resolveTarget(requestedPath);
      } catch (error: unknown) {
        if (error instanceof BridgeFailure) {
          throw error;
        }
        throw watchAuthorizationError(error);
      }
      if (target.kind === 'file' && options.recursive) {
        throw coded('invalid-argument', 'Recursive watches require a folder.');
      }
      if (this.disposed) {
        return;
      }
      this.records.set(watchId, this.subscribe(watchId, requestedPath, target, options));
    } finally {
      this.pending -= 1;
    }
  }

  unwatch(watchId: unknown): void {
    if (typeof watchId !== 'number' || !Number.isSafeInteger(watchId) || watchId <= 0) {
      throw coded('invalid-argument', 'Watch id must be a positive integer.');
    }
    const record = this.records.get(watchId);
    if (record) {
      this.remove(record);
    }
  }

  /** A new page: the old page's watches are gone and report nothing. */
  dropAll(): void {
    for (const record of [...this.records.values()]) {
      this.remove(record);
    }
  }

  /** Re-checks every watch against the live grant now (a permission change). */
  recheckAll(): void {
    for (const record of [...this.records.values()]) {
      void this.recheck(record).then((state) => {
        if (state !== 'ok') {
          this.end(record, state, []);
        }
      });
    }
  }

  dispose(): void {
    this.disposed = true;
    this.dropAll();
  }

  private statOf(path: string): Promise<StatLike> {
    return this.deps.stat ? this.deps.stat(path) : nodeFs.stat(path);
  }

  private async verifyStat(path: string): Promise<StatLike> {
    try {
      return await this.statOf(path);
    } catch (error: unknown) {
      throw watchAuthorizationError(error);
    }
  }

  /** Port of `resolveBoardWatchTarget` (`rpc/watch.ts:53-103`). */
  private async resolveTarget(requestedPath: string): Promise<Target> {
    const { access } = this.deps;
    if (this.deps.grant().effective.fileSystem === false) {
      try {
        const hosted = await access.hostedMatch(requestedPath);
        if (hosted === undefined) {
          await access.authorize(requestedPath, 'read'); // ENOENT or the denial
          throw coded('permission-denied', 'Only the exact hosted document can be watched.');
        }
        const stats = await this.verifyStat(hosted);
        if (!stats.isFile()) {
          throw coded('permission-denied', 'Only a regular hosted document can be watched.');
        }
        return { path: hosted, kind: 'file', intent: 'read' };
      } catch (error: unknown) {
        if (errnoCode(error) === 'permission-denied') {
          throw error;
        }
        throw watchAuthorizationError(error);
      }
    }
    try {
      const listPath = await access.authorize(requestedPath, 'list');
      const stats = await this.verifyStat(listPath);
      if (stats.isDirectory()) {
        return { path: listPath, kind: 'folder', intent: 'list' };
      }
      const readPath = await access.authorize(requestedPath, 'read');
      if (!(await this.verifyStat(readPath)).isFile()) {
        throw coded('permission-denied', 'Only regular files and folders can be watched.');
      }
      return { path: readPath, kind: 'file', intent: 'read' };
    } catch (listError: unknown) {
      if (errnoCode(listError) === 'not-found') {
        throw listError;
      }
      try {
        const readPath = await access.authorize(requestedPath, 'read');
        if (!(await this.verifyStat(readPath)).isFile()) {
          throw coded('permission-denied', 'Only regular files and folders can be watched.');
        }
        return { path: readPath, kind: 'file', intent: 'read' };
      } catch (readError: unknown) {
        if (errnoCode(readError) === 'not-found') {
          throw readError;
        }
        throw watchAuthorizationError(readError);
      }
    }
  }

  private subscribe(id: number, requestedPath: string, target: Target, options: { recursive: boolean; debounceMs: number }): WatchRecord {
    const { platform } = this.deps;
    const pm = pathModule(platform);
    const base = target.kind === 'folder' ? target.path : pm.dirname(target.path);
    const targetKey = comparePathKey(target.path, platform);
    const record = {
      id,
      requestedPath,
      target,
      recursive: options.recursive,
      ended: false,
    } as WatchRecord;
    record.batcher = new WatchBatcher({
      debounceMs: options.debounceMs,
      maxChanges: MAX_WATCH_BATCH_CHANGES,
      timers: this.deps.timers,
      flush: (batch) => void this.onFlush(record, batch),
    });
    record.subscription = this.deps.source.watch(base, target.kind === 'folder' && options.recursive, (eventPath, kind) => {
      if (record.ended) {
        return;
      }
      if (target.kind === 'file' && comparePathKey(eventPath, platform) !== targetKey) {
        return;
      }
      if (target.kind === 'folder' && !isPathInside(base, eventPath, platform)) {
        return;
      }
      record.batcher.add(base + eventPath.slice(base.length), kind);
    });
    return record;
  }

  /**
   * Port of `recheckBoardWatches` for one record: `ok` while the target is still authorised and of the same type,
   * `removed` when it no longer exists, `revoked` otherwise.
   */
  private async recheck(record: WatchRecord): Promise<'ok' | 'removed' | 'revoked'> {
    try {
      const target = await this.resolveTarget(record.requestedPath);
      if (target.kind !== record.target.kind) {
        return 'revoked';
      }
      record.target.path = target.path;
      return 'ok';
    } catch (error: unknown) {
      return errnoCode(error) === 'not-found' ? 'removed' : 'revoked';
    }
  }

  private async onFlush(record: WatchRecord, batch: { changes: Array<{ path: string; kind: ChangeKind }>; overflow: boolean }): Promise<void> {
    if (record.ended || this.records.get(record.id) !== record) {
      return;
    }
    try {
      const state = await this.recheck(record);
      if (record.ended || this.records.get(record.id) !== record) {
        return;
      }
      const changes = batch.changes.map((change) => ({ path: change.path, type: change.kind }));
      if (state === 'removed') {
        this.end(record, 'removed', changes, batch.overflow); // the target is gone: the last changes still arrive, with the end
        return;
      }
      if (state === 'revoked') {
        this.end(record, 'revoked', []);
        return;
      }
      if (changes.length > 0 || batch.overflow) {
        this.send(record, { changes, ...(batch.overflow ? { rescan: true as const } : {}) });
      }
    } catch (error: unknown) {
      this.deps.log?.warn(`persephone.watch flush failed: ${errorMessage(error)}`);
    }
  }

  private end(record: WatchRecord, ended: 'removed' | 'revoked', changes: PathWatchBatch['changes'], overflow = false): void {
    if (record.ended) {
      return;
    }
    this.send(record, { changes, ...(overflow ? { rescan: true as const } : {}), ended });
    this.remove(record);
  }

  private send(record: WatchRecord, batch: PathWatchBatch): void {
    this.deps.post(PERSEPHONE_WATCH_EVENT, { watchId: record.id, batch });
  }

  private remove(record: WatchRecord): void {
    record.ended = true;
    record.batcher.dispose();
    record.subscription.dispose();
    this.records.delete(record.id);
  }
}
