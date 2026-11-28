// One job: queue page debug entries and send them in bounded batches: coalesce duplicates, flush on a short
// timer (at once for errors), rate limit with a token bucket and cap the queue. DOM-free, timers injected.
import { MAX_BATCH_CHARS, MAX_BATCH_ENTRIES, type WireEntry } from '../debug/debugProtocol';

export interface DebugTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface BatchMessage {
  entries: WireEntry[];
  suppressed?: number;
}

export interface DebugBatcherDeps {
  timers: DebugTimers;
  now(): number;
  send(batch: BatchMessage): void;
}

export const FLUSH_DELAY_MS = 100;
export const BUCKET_CAPACITY = 200;
export const BUCKET_REFILL_PER_SECOND = 100;
export const QUEUE_CAP = 1000;
const MAX_REMEMBERED_URLS = 100;

function entryChars(entry: WireEntry): number {
  return entry.text.length + (entry.stack?.length ?? 0);
}

export class DebugBatcher {
  private queue: WireEntry[] = [];
  private suppressed = 0;
  private tokens = BUCKET_CAPACITY;
  private lastRefill: number;
  private timer: { handle: unknown; immediate: boolean } | undefined;
  /** URLs a `csp` entry already named: a `resource` entry for the same URL is the same event. */
  private readonly blockedUrls = new Set<string>();
  /** The queue's last entry may still absorb duplicates. */
  private lastIsOpen = false;

  constructor(private readonly deps: DebugBatcherDeps) {
    this.lastRefill = deps.now();
  }

  /** `url` is set for `csp` and `resource` entries so the pair of one blocked load is reported once. */
  add(entry: WireEntry, url?: string): void {
    if (url !== undefined && this.dedupeByUrl(entry, url)) {
      return;
    }
    const last = this.queue[this.queue.length - 1];
    if (last && this.lastIsOpen && last.kind === entry.kind && last.level === entry.level && last.text === entry.text) {
      last.repeat = (last.repeat ?? 1) + (entry.repeat ?? 1);
      return;
    }
    if (!this.takeToken() || this.queue.length >= QUEUE_CAP) {
      this.suppressed++;
      this.schedule(false);
      return;
    }
    this.queue.push(entry);
    this.lastIsOpen = true;
    this.schedule(entry.level === 'error');
  }

  /** Sends everything queued now (the page may be going away). */
  flushNow(): void {
    this.clearTimer();
    do {
      this.flushOnce();
    } while (this.queue.length > 0);
    this.clearTimer(); // flushOnce re-arms the timer while entries remain
  }

  dispose(): void {
    this.clearTimer();
    this.queue = [];
  }

  /** True when the entry duplicates a CSP block and must not be queued. */
  private dedupeByUrl(entry: WireEntry, url: string): boolean {
    if (entry.kind === 'csp') {
      if (this.blockedUrls.size >= MAX_REMEMBERED_URLS) {
        this.blockedUrls.clear();
      }
      this.blockedUrls.add(url);
      const before = this.queue.length;
      this.queue = this.queue.filter((queued) => !(queued.kind === 'resource' && queued.text.includes(url)));
      if (this.queue.length !== before) {
        this.lastIsOpen = false;
      }
      return false;
    }
    return entry.kind === 'resource' && this.blockedUrls.has(url);
  }

  private takeToken(): boolean {
    const now = this.deps.now();
    const elapsed = Math.max(0, now - this.lastRefill);
    this.lastRefill = now;
    this.tokens = Math.min(BUCKET_CAPACITY, this.tokens + (elapsed * BUCKET_REFILL_PER_SECOND) / 1000);
    if (this.tokens < 1) {
      return false;
    }
    this.tokens -= 1;
    return true;
  }

  private schedule(immediate: boolean): void {
    if (this.timer && (this.timer.immediate || !immediate)) {
      return;
    }
    this.clearTimer();
    const handle = this.deps.timers.setTimeout(() => {
      this.timer = undefined;
      this.flushOnce();
    }, immediate ? 0 : FLUSH_DELAY_MS);
    this.timer = { handle, immediate };
  }

  private clearTimer(): void {
    if (this.timer) {
      this.deps.timers.clearTimeout(this.timer.handle);
      this.timer = undefined;
    }
  }

  private flushOnce(): void {
    if (this.queue.length === 0 && this.suppressed === 0) {
      return;
    }
    const entries: WireEntry[] = [];
    let chars = 0;
    while (this.queue.length > 0 && entries.length < MAX_BATCH_ENTRIES) {
      const next = this.queue[0];
      if (entries.length > 0 && chars + entryChars(next) > MAX_BATCH_CHARS) {
        break;
      }
      chars += entryChars(next);
      entries.push(next);
      this.queue.shift();
    }
    this.lastIsOpen = false;
    const batch: BatchMessage = { entries };
    if (this.suppressed > 0) {
      batch.suppressed = this.suppressed;
      entries.push({
        t: this.deps.now(),
        kind: 'console',
        level: 'warn',
        text: `${this.suppressed} messages suppressed by the rate limit`,
      });
      this.suppressed = 0;
    }
    this.deps.send(batch);
    if (this.queue.length > 0) {
      this.schedule(false);
    }
  }
}
