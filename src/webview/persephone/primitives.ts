// Page-side building blocks of `window.persephone`, ported from Persephone's `board-shim/primitives.ts:24-79`.
// DOM-free.

/** A value that is awaited until the first `settle` (Persephone's `SettledValue`). */
export class SettledValue<T> {
  private settled = false;
  private value: T | undefined;
  private readonly waiters: Array<(value: T) => void> = [];

  get isSettled(): boolean {
    return this.settled;
  }

  settle(value: T): void {
    if (this.settled) {
      return;
    }
    this.settled = true;
    this.value = value;
    for (const waiter of this.waiters) {
      waiter(value);
    }
    this.waiters.length = 0;
  }

  get(): Promise<T> {
    if (this.settled) {
      return Promise.resolve(this.value as T);
    }
    return new Promise<T>((resolve) => this.waiters.push(resolve));
  }

  peek(): T | undefined {
    return this.value;
  }
}

/** A list of callbacks: `add` returns the unsubscribe function; an optional replay runs synchronously inside `add`. */
export class Listeners<T extends unknown[]> {
  private readonly callbacks = new Set<(...args: T) => void | Promise<void>>();

  constructor(
    private readonly label: string,
    private readonly options?: {
      replay?: () => T;
      /** Where a throwing callback is reported (default `console.error`). */
      log?: (...args: unknown[]) => void;
    },
  ) {}

  private report(error: unknown): void {
    (this.options?.log ?? ((...args) => console.error(...args)))(this.label, error);
  }

  get size(): number {
    return this.callbacks.size;
  }

  add(callback: (...args: T) => void | Promise<void>): () => void {
    this.callbacks.add(callback);
    const replay = this.options?.replay;
    if (replay) {
      try {
        void callback(...replay());
      } catch (error: unknown) {
        this.report(error);
      }
    }
    return () => {
      this.callbacks.delete(callback);
    };
  }

  /** Iterates a snapshot; a callback that throws is logged and the others still run. */
  emit(...args: T): void {
    for (const callback of [...this.callbacks]) {
      try {
        void callback(...args);
      } catch (error: unknown) {
        this.report(error);
      }
    }
  }
}

/** Combines API fragments without invoking getters or losing their descriptors; a duplicate key throws. */
export function composeApi(...fragments: object[]): object {
  const api = {};
  const keys = new Set<PropertyKey>();
  for (const fragment of fragments) {
    const descriptors = Object.getOwnPropertyDescriptors(fragment);
    for (const key of Reflect.ownKeys(descriptors)) {
      if (keys.has(key)) {
        throw new Error(`Duplicate board API member ${String(key)}.`);
      }
      keys.add(key);
    }
    Object.defineProperties(api, descriptors);
  }
  return api;
}
