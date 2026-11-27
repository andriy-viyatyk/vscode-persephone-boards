// One job: the seen-kinds policy. One set per window (the tool API gives no chat session id), cleared
// on an empty-path call (an agent orienting itself) and after an idle period.
import type { SeenKinds } from './aiVisionLoader';

export const SEEN_KINDS_IDLE_MS = 10 * 60 * 1000;

export class SeenKindsSession {
  private seen: SeenKinds = new Set();
  private lastUsed: number;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly idleMs: number = SEEN_KINDS_IDLE_MS,
  ) {
    this.lastUsed = now();
  }

  /** The set to pass to the resolver for the call that is starting now. */
  begin(path: string): SeenKinds {
    const at = this.now();
    if (path.trim() === '' || at - this.lastUsed > this.idleMs) {
      this.seen = new Set();
    }
    this.lastUsed = at;
    return this.seen;
  }
}
