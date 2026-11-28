// Per-watch change merging, overflow and debounce. Pure: the timer is injected.

export interface BoardFsChange {
  path: string;
  kind: 'created' | 'changed' | 'deleted';
}

export interface BoardFsChangeBatch {
  changes: BoardFsChange[];
  /** More changes happened than fit in `changes`: rescan. */
  overflow: boolean;
}

export interface BatchTimers<Handle = unknown> {
  set(callback: () => void, ms: number): Handle;
  clear(handle: Handle): void;
}

export type ChangeKind = BoardFsChange['kind'];

/** The kind a path ends up with after `next` follows `previous`; undefined drops the path. */
export function mergeKinds(previous: ChangeKind, next: ChangeKind): ChangeKind | undefined {
  if (previous === 'created') {
    if (next === 'deleted') {
      return undefined; // never existed for the board
    }
    return 'created';
  }
  if (previous === 'changed') {
    return next === 'deleted' ? 'deleted' : 'changed';
  }
  // previous === 'deleted'
  return next === 'deleted' ? 'deleted' : 'changed';
}

export class WatchBatcher<Handle = unknown> {
  private pending = new Map<string, ChangeKind>();
  private overflow = false;
  private handle: Handle | undefined;
  private disposed = false;

  constructor(
    private readonly options: { debounceMs: number; maxChanges: number; timers: BatchTimers<Handle>; flush: (batch: BoardFsChangeBatch) => void },
  ) {}

  add(path: string, kind: ChangeKind): void {
    if (this.disposed) {
      return;
    }
    const previous = this.pending.get(path);
    if (previous !== undefined) {
      const merged = mergeKinds(previous, kind);
      if (merged === undefined) {
        this.pending.delete(path);
      } else {
        this.pending.set(path, merged);
      }
    } else if (this.pending.size >= this.options.maxChanges) {
      this.overflow = true;
    } else {
      this.pending.set(path, kind);
    }
    this.arm();
  }

  /** Posts what is pending now (nothing when empty and no overflow). */
  flush(): void {
    this.disarm();
    if (this.disposed || (this.pending.size === 0 && !this.overflow)) {
      return;
    }
    const changes = [...this.pending].map(([path, kind]) => ({ path, kind }));
    const overflow = this.overflow;
    this.pending = new Map();
    this.overflow = false;
    this.options.flush({ changes, overflow });
  }

  dispose(): void {
    this.disposed = true;
    this.disarm();
    this.pending.clear();
  }

  private arm(): void {
    this.disarm();
    this.handle = this.options.timers.set(() => {
      this.handle = undefined;
      this.flush();
    }, this.options.debounceMs);
  }

  private disarm(): void {
    if (this.handle !== undefined) {
      this.options.timers.clear(this.handle);
      this.handle = undefined;
    }
  }
}
