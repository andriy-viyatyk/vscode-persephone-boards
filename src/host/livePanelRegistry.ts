// One job: know the live board pages (tabs, editors, views) and reload the affected ones when a permission changes.
import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { EnsureMode } from '../permissions/permissionService';

export type PanelReload = (mode: EnsureMode) => Promise<void>;

interface LivePanel {
  entry: BoardEntry;
  reload: PanelReload;
}

export class LivePanelRegistry {
  private readonly panels = new Set<LivePanel>();

  /** Registers a live panel; dispose when the panel goes away. */
  register(entry: BoardEntry, reload: PanelReload): vscode.Disposable {
    const panel: LivePanel = { entry, reload };
    this.panels.add(panel);
    return { dispose: () => void this.panels.delete(panel) };
  }

  /** Reloads every live panel whose board matches; resolves when all reloads finished. Never rejects. */
  async reloadWhere(predicate: (entry: BoardEntry) => boolean, mode: EnsureMode): Promise<void> {
    const matching = [...this.panels].filter((panel) => predicate(panel.entry));
    await Promise.all(matching.map((panel) => panel.reload(mode).catch(() => undefined)));
  }

  get size(): number {
    return this.panels.size;
  }
}
