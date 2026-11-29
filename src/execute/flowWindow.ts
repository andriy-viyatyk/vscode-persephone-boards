// The in-flight window of one job (D4): bytes posted and not yet acknowledged by the page. Above `high` the producer is
// paused, below `low` it resumes. Pure, no timers: the page's acknowledgements drive it.
import { JOB_WINDOW_HIGH, JOB_WINDOW_LOW } from './executeLimits';

export class FlowWindow {
  private inFlight = 0;
  private stopped = false;
  private released = false;

  constructor(
    private readonly control: { pause(): void; resume(): void },
    private readonly high = JOB_WINDOW_HIGH,
    private readonly low = JOB_WINDOW_LOW,
  ) {}

  get bytesInFlight(): number {
    return this.inFlight;
  }

  get isPaused(): boolean {
    return this.stopped;
  }

  /** `bytes` were posted to the page. */
  posted(bytes: number): void {
    if (this.released) {
      return;
    }
    this.inFlight += bytes;
    if (!this.stopped && this.inFlight > this.high) {
      this.stopped = true;
      this.control.pause();
    }
  }

  /** The page consumed `bytes` (an unknown or oversized count is clamped: a page cannot drive the counter negative). */
  acknowledged(bytes: number): void {
    if (this.released || !Number.isFinite(bytes) || bytes <= 0) {
      return;
    }
    this.inFlight = Math.max(0, this.inFlight - bytes);
    if (this.stopped && this.inFlight < this.low) {
      this.stopped = false;
      this.control.resume();
    }
  }

  /** Nobody will acknowledge any more (the job is detached from its page): resume a paused producer and stop counting. */
  release(): void {
    this.released = true;
    this.inFlight = 0;
    if (this.stopped) {
      this.stopped = false;
      this.control.resume();
    }
  }
}
