// One job: the number of busy boards as a badge on the Persephone Boards activity-bar icon (the badge of the Boards tree view).
import type * as vscode from 'vscode';
import type { BoardBusyState } from '../host/boardBusyState';

export class BusyBadge {
  private readonly subscription: { dispose(): void };

  constructor(
    private readonly view: Pick<vscode.TreeView<unknown>, 'badge'>,
    busy: Pick<BoardBusyState, 'busyKeys' | 'onDidChange'>,
  ) {
    this.subscription = busy.onDidChange(() => this.update(busy));
    this.update(busy);
  }

  private update(busy: Pick<BoardBusyState, 'busyKeys'>): void {
    const count = new Set(busy.busyKeys()).size;
    this.view.badge = count > 0 ? { value: count, tooltip: count === 1 ? '1 busy board' : `${count} busy boards` } : undefined;
  }

  dispose(): void {
    this.subscription.dispose();
    this.view.badge = undefined;
  }
}
