// One job: a bounded ring of one page's debug entries, with filtered reads. Pure.
import { LEVEL_RANK, type DebugLevel, type WireEntryKind, type WireSource } from './debugProtocol';

export type HostEntryKind = WireEntryKind | 'bridge' | 'marker' | 'app';

export interface HostEntry {
  /** Per-page counter; keeps counting across reloads, so `sinceSeq` never repeats or skips. */
  seq: number;
  /** Epoch ms (the page's clock for page entries, the host's for `bridge` and `marker`). */
  time: number;
  kind: HostEntryKind;
  level: DebugLevel;
  text: string;
  stack?: string;
  source?: WireSource;
  repeat: number;
}

export type NewEntry = Omit<HostEntry, 'seq' | 'repeat'> & { repeat?: number };

export interface ReadOptions {
  minLevel?: DebugLevel;
  /** Entries with `seq >= sinceSeq` (pass the `nextSeq` of the previous read). */
  sinceSeq?: number;
  kinds?: readonly HostEntryKind[];
  /** At most this many: the most recent ones, or the oldest ones after `sinceSeq` when that is given. */
  limit?: number;
}

export interface ReadResult {
  entries: HostEntry[];
  /** Pass as `sinceSeq` next time. */
  nextSeq: number;
  /** Evicted from the ring since the last clear. */
  dropped: number;
  /** Refused by a rate limit since the last clear. */
  suppressed: number;
  /** Reloads seen by this page instance. */
  reloads: number;
}

export const DEFAULT_CAPACITY = 500;

export class DebugBuffer {
  private entries: HostEntry[] = [];
  private nextSeq = 1;
  private dropped = 0;
  private suppressed = 0;
  private reloads = 0;

  constructor(private readonly capacity = DEFAULT_CAPACITY) {}

  push(entry: NewEntry): HostEntry {
    const stored: HostEntry = { ...entry, seq: this.nextSeq++, repeat: entry.repeat ?? 1 };
    this.entries.push(stored);
    if (this.entries.length > this.capacity) {
      this.entries.shift();
      this.dropped++;
    }
    return stored;
  }

  /** Empties the ring and the counters; `seq` keeps counting. */
  clear(): void {
    this.entries = [];
    this.dropped = 0;
    this.suppressed = 0;
  }

  /** The page reloaded: clear, then leave one marker. */
  markReload(text: string, time: number): void {
    this.clear();
    this.reloads++;
    this.push({ time, kind: 'marker', level: 'info', text });
  }

  addSuppressed(count: number): void {
    if (count > 0) {
      this.suppressed += count;
    }
  }

  read(options: ReadOptions = {}): ReadResult {
    const { minLevel, sinceSeq, kinds, limit } = options;
    const minRank = minLevel === undefined ? 0 : LEVEL_RANK[minLevel];
    let matching = this.entries.filter((entry) => {
      if (sinceSeq !== undefined && entry.seq < sinceSeq) {
        return false;
      }
      if (kinds && !kinds.includes(entry.kind)) {
        return false;
      }
      return entry.kind === 'marker' || entry.kind === 'bridge' || LEVEL_RANK[entry.level] >= minRank;
    });
    let nextSeq = this.nextSeq;
    if (limit !== undefined && limit >= 0 && matching.length > limit) {
      if (sinceSeq !== undefined) {
        matching = matching.slice(0, limit);
        nextSeq = (matching[matching.length - 1]?.seq ?? sinceSeq - 1) + 1;
      } else {
        matching = matching.slice(matching.length - limit);
      }
    }
    return {
      entries: matching.map((entry) => ({ ...entry })),
      nextSeq,
      dropped: this.dropped,
      suppressed: this.suppressed,
      reloads: this.reloads,
    };
  }
}
