// Which boards are busy (US-065). One flag per page (`panel(key)`); a board is busy while any of its pages is. A page's flag
// survives reloads of that page and is cleared when the page's handle is disposed. Pure: no `vscode` import.
export interface BusyHandle {
  get(): boolean;
  set(busy: boolean): void;
  dispose(): void;
}

export class BoardBusyState {
  private readonly counts = new Map<string, number>();
  private readonly listeners = new Set<(keys: string[]) => void>();

  /** A new page flag for the board `key` (starts `false`). */
  panel(key: string): BusyHandle {
    let busy = false;
    const apply = (next: boolean): void => {
      if (busy === next) {
        return;
      }
      busy = next;
      const before = this.counts.get(key) ?? 0;
      const after = before + (next ? 1 : -1);
      if (after === 0) {
        this.counts.delete(key);
      } else {
        this.counts.set(key, after);
      }
      if (before === 0 || after === 0) {
        this.emit([key]);
      }
    };
    return { get: () => busy, set: apply, dispose: () => apply(false) };
  }

  isBusy(key: string): boolean {
    return this.counts.has(key);
  }

  busyKeys(): string[] {
    return [...this.counts.keys()];
  }

  /** `listener` receives the keys whose busy state changed. */
  onDidChange(listener: (keys: string[]) => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => void this.listeners.delete(listener) };
  }

  private emit(keys: string[]): void {
    for (const listener of [...this.listeners]) {
      listener(keys);
    }
  }
}
