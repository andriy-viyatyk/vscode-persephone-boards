import * as vscode from 'vscode';
import { BOARD_MANIFEST_FILE } from './boardManifest';
import type { BoardContainer } from './boardSources';

const DEBOUNCE_MS = 200;

/**
 * One set of file system watchers per container, debounced into a single callback. Only manifest
 * files are watched (never a glob below a board folder; boards can contain `node_modules`).
 */
export class BoardWatcher implements vscode.Disposable {
  private watchers: vscode.FileSystemWatcher[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private signature = '';

  constructor(private readonly onChange: () => void) {}

  /** Replace the watcher set. */
  watch(containers: readonly BoardContainer[]): void {
    const signature = containers
      .map((container) => `${container.watchBase.toString()}|${container.watchPrefix}|${container.selfMayBeBoard}`)
      .join(';');
    if (signature === this.signature && this.watchers.length > 0) {
      return;
    }
    this.signature = signature;
    this.disposeWatchers();
    if (this.disposed) {
      return;
    }
    for (const container of containers) {
      // `*` catches folder-level events (deleting a whole board folder); the manifest glob catches edits.
      const patterns = [`${container.watchPrefix}*`, `${container.watchPrefix}*/${BOARD_MANIFEST_FILE}`];
      if (container.selfMayBeBoard) {
        patterns.push(`${container.watchPrefix}${BOARD_MANIFEST_FILE}`);
      }
      for (const pattern of patterns) {
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(container.watchBase, pattern));
        const schedule = (): void => this.schedule();
        watcher.onDidCreate(schedule);
        watcher.onDidChange(schedule);
        watcher.onDidDelete(schedule);
        this.watchers.push(watcher);
      }
    }
  }

  private schedule(): void {
    if (this.disposed) {
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.onChange();
    }, DEBOUNCE_MS);
  }

  private disposeWatchers(): void {
    for (const watcher of this.watchers) {
      watcher.dispose();
    }
    this.watchers = [];
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.disposeWatchers();
  }
}
