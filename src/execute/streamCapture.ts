// Output handling of one run: a capped streaming UTF-8 decoder per stream and a batcher that coalesces chunks.
// Pure: no `vscode` import.
import { MAX_BATCH_BYTES, MAX_OUTPUT_BYTES, OUTPUT_FLUSH_MS } from './executeLimits';

export type OutputStream = 'stdout' | 'stderr';

/**
 * Counts raw bytes, keeps the first `maxBytes` and decodes them as UTF-8 (a character split across chunks decodes
 * correctly; invalid bytes become U+FFFD; a BOM at the start is dropped). Bytes beyond the cap are counted and
 * dropped: the caller keeps reading the pipe so the child never blocks.
 */
export class StreamCapture {
  private readonly decoder = new TextDecoder('utf-8');
  private accepted = 0;
  private total = 0;
  private cut = false;

  constructor(private readonly maxBytes = MAX_OUTPUT_BYTES) {}

  /** The decoded text of the bytes that fit under the cap ('' when none, or only a half character so far). */
  push(chunk: Uint8Array): string {
    this.total += chunk.length;
    const room = this.maxBytes - this.accepted;
    if (room <= 0) {
      this.cut = this.cut || chunk.length > 0;
      return '';
    }
    const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
    if (chunk.length > room) {
      this.cut = true;
    }
    this.accepted += part.length;
    return this.decoder.decode(part, { stream: true });
  }

  /** Text held back by the decoder (a half character at the very end becomes U+FFFD). */
  end(): string {
    return this.decoder.decode();
  }

  get truncated(): boolean {
    return this.cut;
  }

  /** Raw bytes seen, dropped ones included. */
  get bytes(): number {
    return this.total;
  }
}

export interface BatcherTimers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: BatcherTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Coalesces output into few messages: a timer flush after `flushMs`, an immediate flush at `maxBytes`, and a flush
 * when the stream switches so the interleaving of stdout and stderr is kept.
 */
export class OutputBatcher {
  private pendingStream: OutputStream | undefined;
  private pending = '';
  private pendingBytes = 0;
  private handle: unknown;
  private disposed = false;

  constructor(
    private readonly emit: (stream: OutputStream, text: string) => void,
    private readonly options: { flushMs?: number; maxBytes?: number; timers?: BatcherTimers } = {},
  ) {}

  add(stream: OutputStream, text: string): void {
    if (this.disposed || text.length === 0) {
      return;
    }
    if (this.pendingStream !== undefined && this.pendingStream !== stream) {
      this.flush();
    }
    this.pendingStream = stream;
    this.pending += text;
    this.pendingBytes += Buffer.byteLength(text, 'utf8');
    if (this.pendingBytes >= (this.options.maxBytes ?? MAX_BATCH_BYTES)) {
      this.flush();
      return;
    }
    if (this.handle === undefined) {
      const timers = this.options.timers ?? realTimers;
      this.handle = timers.set(() => {
        this.handle = undefined;
        this.flush();
      }, this.options.flushMs ?? OUTPUT_FLUSH_MS);
    }
  }

  flush(): void {
    this.clearTimer();
    if (this.disposed || this.pendingStream === undefined || this.pending.length === 0) {
      return;
    }
    const stream = this.pendingStream;
    const text = this.pending;
    this.pendingStream = undefined;
    this.pending = '';
    this.pendingBytes = 0;
    this.emit(stream, text);
  }

  /** Drops what is pending: nothing is emitted afterwards. */
  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    this.pending = '';
    this.pendingStream = undefined;
  }

  private clearTimer(): void {
    if (this.handle !== undefined) {
      (this.options.timers ?? realTimers).clear(this.handle);
      this.handle = undefined;
    }
  }
}
