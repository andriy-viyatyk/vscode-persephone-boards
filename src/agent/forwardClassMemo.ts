// One job: remember the inner classifications of forwarded calls for a short time, keeping the WEAKEST answer
// (`read` beats `method`), so a call that was ever classified as a read (no Restricted Mode refusal) is sent to the test instance
// with `expect: "read"` and the hook refuses it if it has since become a mutation. Pure; the clock is injected.

export type MemoKind = 'read' | 'method';

export const MEMO_TTL_MS = 30_000;
export const MEMO_MAX_ENTRIES = 50;

export class ForwardClassMemo {
  private readonly entries = new Map<string, { kind: MemoKind; at: number }>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = MEMO_TTL_MS,
    private readonly maxEntries: number = MEMO_MAX_ENTRIES,
  ) {}

  static key(path: string, args: unknown[] | undefined): string {
    return JSON.stringify([path, args ?? null]);
  }

  record(key: string, kind: MemoKind): void {
    const at = this.now();
    const existing = this.live(key, at);
    // A `read` answer within the window stays; its age restarts only when it is seen again.
    const weakest: MemoKind = existing === 'read' || kind === 'read' ? 'read' : 'method';
    this.entries.delete(key);
    this.entries.set(key, { kind: weakest, at });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.entries.delete(oldest);
    }
  }

  lookup(key: string): MemoKind | undefined {
    return this.live(key, this.now());
  }

  private live(key: string, at: number): MemoKind | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    if (at - entry.at > this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.kind;
  }
}
