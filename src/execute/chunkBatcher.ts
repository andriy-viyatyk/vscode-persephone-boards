// Bytes twin of `OutputBatcher` (`streamCapture.ts`) for `persephone.execute`: coalesces raw chunks per stream, flushes on a
// stream switch, after `flushMs` and at `maxBytes`. The emitted buffer is a private copy (the child's chunks may be pooled
// memory). Pure: no `vscode` import.
import { JOB_BATCH_BYTES, JOB_FLUSH_MS } from './executeLimits';
import type { BatcherTimers } from './streamCapture';
import type { OutputStream } from './streamCapture';

const realTimers: BatcherTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class ChunkBatcher {
  private pendingStream: OutputStream | undefined;
  private pending: Buffer[] = [];
  private pendingBytes = 0;
  private handle: unknown;
  private disposed = false;

  constructor(
    private readonly emit: (stream: OutputStream, bytes: Uint8Array) => void,
    private readonly options: { flushMs?: number; maxBytes?: number; timers?: BatcherTimers } = {},
  ) {}

  add(stream: OutputStream, chunk: Buffer): void {
    if (this.disposed || chunk.length === 0) {
      return;
    }
    if (this.pendingStream !== undefined && this.pendingStream !== stream) {
      this.flush();
    }
    this.pendingStream = stream;
    this.pending.push(chunk);
    this.pendingBytes += chunk.length;
    if (this.pendingBytes >= (this.options.maxBytes ?? JOB_BATCH_BYTES)) {
      this.flush();
      return;
    }
    if (this.handle === undefined) {
      const timers = this.options.timers ?? realTimers;
      this.handle = timers.set(() => {
        this.handle = undefined;
        this.flush();
      }, this.options.flushMs ?? JOB_FLUSH_MS);
    }
  }

  flush(): void {
    this.clearTimer();
    if (this.disposed || this.pendingStream === undefined || this.pending.length === 0) {
      return;
    }
    const stream = this.pendingStream;
    const bytes = new Uint8Array(this.pendingBytes);
    let offset = 0;
    for (const part of this.pending) {
      bytes.set(part, offset);
      offset += part.length;
    }
    this.pendingStream = undefined;
    this.pending = [];
    this.pendingBytes = 0;
    this.emit(stream, bytes);
  }

  /** Drops what is pending: nothing is emitted afterwards. */
  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    this.pending = [];
    this.pendingBytes = 0;
    this.pendingStream = undefined;
  }

  private clearTimer(): void {
    if (this.handle !== undefined) {
      (this.options.timers ?? realTimers).clear(this.handle);
      this.handle = undefined;
    }
  }
}
