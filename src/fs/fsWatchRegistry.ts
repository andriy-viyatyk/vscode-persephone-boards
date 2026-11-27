// One panel's file watchers: cap, batching, live-grant backstop and teardown.
import * as vscode from 'vscode';
import { BridgeFailure, FS_CHANGE_EVENT } from '../bridge/protocol';
import { joinBoardPath, relativeUnder, type PathPlatform } from './boardPaths';
import { MAX_BATCH_CHANGES, MAX_WATCHES_PER_PANEL, WATCH_DEBOUNCE_MS } from './fsLimits';
import { WatchBatcher, type BatchTimers, type ChangeKind } from './watchBatcher';

export interface WatchSpec {
  /** Real file-system path of the (already checked) base folder. */
  baseFsPath: string;
  /** The base as the board spelled it (normalised); events are reported below it. */
  baseBoardPath: string;
  pattern: string;
}

export interface FsWatchRegistryOptions {
  post(event: string, data: unknown): void;
  /** Live check of the board's read grant; when false everything is torn down instead of posted. */
  isAllowed(): boolean;
  platform?: PathPlatform;
  debounceMs?: number;
  maxWatches?: number;
}

const realTimers: BatchTimers<ReturnType<typeof setTimeout>> = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle),
};

interface Entry {
  watcher: vscode.FileSystemWatcher;
  batcher: WatchBatcher<ReturnType<typeof setTimeout>>;
}

export class FsWatchRegistry implements vscode.Disposable {
  private readonly entries = new Map<string, Entry>();
  private counter = 0;
  private closed = false;

  constructor(private readonly options: FsWatchRegistryOptions) {}

  get size(): number {
    return this.entries.size;
  }

  add(spec: WatchSpec): string {
    if (this.closed) {
      throw new BridgeFailure('internal', 'the panel is closed');
    }
    if (this.entries.size >= (this.options.maxWatches ?? MAX_WATCHES_PER_PANEL)) {
      throw new BridgeFailure('limit-exceeded', `at most ${this.options.maxWatches ?? MAX_WATCHES_PER_PANEL} watchers per board`);
    }
    const platform = this.options.platform ?? process.platform;
    const watchId = `w${++this.counter}`;
    const batcher = new WatchBatcher({
      debounceMs: this.options.debounceMs ?? WATCH_DEBOUNCE_MS,
      maxChanges: MAX_BATCH_CHANGES,
      timers: realTimers,
      flush: (batch) => {
        if (!this.options.isAllowed()) {
          this.disposeAll();
          return;
        }
        this.options.post(FS_CHANGE_EVENT, { watchId, changes: batch.changes, overflow: batch.overflow });
      },
    });
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(spec.baseFsPath), spec.pattern));
    const report = (kind: ChangeKind) => (uri: vscode.Uri) => {
      const segments = relativeUnder(spec.baseFsPath, uri.fsPath, platform);
      if (segments && segments.length > 0) {
        batcher.add(joinBoardPath(spec.baseBoardPath, segments.join('/')), kind);
      }
    };
    watcher.onDidCreate(report('created'));
    watcher.onDidChange(report('changed'));
    watcher.onDidDelete(report('deleted'));
    this.entries.set(watchId, { watcher, batcher });
    return watchId;
  }

  /** Idempotent. */
  remove(watchId: string): void {
    const entry = this.entries.get(watchId);
    if (entry) {
      this.entries.delete(watchId);
      entry.batcher.dispose();
      entry.watcher.dispose();
    }
  }

  disposeAll(): void {
    for (const id of [...this.entries.keys()]) {
      this.remove(id);
    }
  }

  dispose(): void {
    this.closed = true;
    this.disposeAll();
  }
}
