import * as vscode from 'vscode';
import { BOARD_MANIFEST_FILE } from './boardManifest';
import type { BoardContainer } from './boardSources';

const DEBOUNCE_MS = 200;
/**
 * Board files besides the manifest whose appearance changes the registry entry: the entry page ("no index.html") and the
 * icon (`ICON_CANDIDATES` in boardRegistry.ts). An agent writes them one by one, often after the manifest.
 */
const ENTRY_FILES = ['index.html', 'icon.svg', 'icon.png', 'icon.ico'];

/**
 * One set of file system watchers per container, debounced into a single callback. Only the manifest and `index.html`
 * of each board are watched (never a glob below a board folder; boards can contain `node_modules`).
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
      // `*` catches folder-level events (deleting a whole board folder); the manifest glob catches edits; the entry-files
      // glob catches a board whose files are written one by one (manifest first): without it the scan that the manifest
      // triggered records "no index.html" / no icon and nothing rescans when they arrive.
      const patterns = [
        `${container.watchPrefix}*`,
        `${container.watchPrefix}*/${BOARD_MANIFEST_FILE}`,
        `${container.watchPrefix}*/{${ENTRY_FILES.join(',')}}`,
      ];
      if (container.selfMayBeBoard) {
        patterns.push(`${container.watchPrefix}${BOARD_MANIFEST_FILE}`, `${container.watchPrefix}{${ENTRY_FILES.join(',')}}`);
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
