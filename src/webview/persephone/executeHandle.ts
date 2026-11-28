// The `execute()` handle state machine: a COPY of Persephone's `shared/execute-handle.ts` (same exports, same rules), so `on`,
// `getText`, `getJson`, `getBytes`, `write`, `endStdin`, `kill` and the one-shot / streaming mixing rule are identical by
// construction. The ONE deliberate edit is marked `// VS Code:` (the `maxBufferedBytes` cap of contract decision 12);
// everything else differs from the original only in formatting. DOM-free.
import { RunnerChannel, concatChunks, errMessage } from './executeTypes';
import type {
  IExecuteError,
  IExecuteHandle,
  IExitInfo,
  RunnerChunkMsg,
  RunnerErrorMsg,
  RunnerExitMsg,
  RunnerInboundChannel,
  RunnerInboundMsg,
  RunnerOutboundChannel,
  RunnerOutboundMsg,
  RunnerStartMsg,
} from './executeTypes';

/** Error thrown by `getJson()` on non-zero exit / missing pattern / parse failure. */
export class RunnerError extends Error {
  constructor(
    message: string,
    public readonly exitCode: number | null,
    public readonly stderr: string,
  ) {
    super(message);
    this.name = 'RunnerError';
  }
}

/** Return the LAST match of `pattern` in `text`, or null if none (iterates a forced-global clone). */
function lastMatch(text: string, pattern: RegExp): RegExpExecArray | null {
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
  let match: RegExpExecArray | null = null;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    match = m;
    if (m.index === re.lastIndex) {re.lastIndex++;} // avoid an infinite loop on a zero-width match
  }
  return match;
}

/** How a handle reaches its runner. */
export interface ExecuteTransport {
  jobId: string;
  label: string;
  send(channel: RunnerOutboundChannel, msg: RunnerOutboundMsg): void;
  subscribe(deliver: (channel: RunnerInboundChannel, msg: RunnerInboundMsg) => void): () => void;
}

type Mode = 'idle' | 'buffered' | 'streaming';

// VS Code: the size cap and its message (contract decision 12).
export interface ExecuteHandleOptions {
  /** Per stream: output the machine would retain (idle or buffered mode) beyond this many bytes is not kept. */
  maxBufferedBytes?: number;
}

// VS Code: the text of the cap error (also used by tests).
export function bufferCapMessage(stream: 'stdout' | 'stderr', cap: number): string {
  return `Output of ${stream} is larger than ${cap} bytes (VS Code limit of getText/getBytes/getJson); use on("stdout") to stream.`;
}

/**
 * Build a handle for a job and start it. Subscribes BEFORE sending `start`, so output produced immediately by the child is
 * never missed.
 */
export function createExecuteHandle(
  transport: ExecuteTransport,
  start: Omit<RunnerStartMsg, 'jobId'>,
  options: ExecuteHandleOptions = {}, // VS Code: the cap option
): IExecuteHandle {
  const { jobId, label } = transport;

  let mode: Mode = 'idle';
  let finished = false;
  let exitInfo: IExitInfo | null = null;
  let errorMessage: string | null = null;

  // Buffered (idle/buffered mode) - accumulate until consumed or streamed.
  const stdoutChunks: Uint8Array[] = [];
  const stderrChunks: Uint8Array[] = [];

  // VS Code: bytes retained per stream and whether idle mode already gave up retaining a stream.
  const retained = { stdout: 0, stderr: 0 };
  const overflowed = { stdout: false, stderr: false };

  // Streaming listeners.
  const stdoutCbs: Array<(chunk: Uint8Array) => void> = [];
  const stderrCbs: Array<(chunk: Uint8Array) => void> = [];
  const exitCbs: Array<(info: IExitInfo) => void> = [];
  const errorCbs: Array<(err: IExecuteError) => void> = [];

  const doneResolvers: Array<() => void> = [];

  const stderrText = () => new TextDecoder().decode(concatChunks(stderrChunks));

  const notify = <T>(cbs: Array<(arg: T) => void>, kind: string, arg: T): void => {
    for (const cb of cbs) {
      try {
        cb(arg);
      } catch (e) {
        console.error(`${label} ${kind} callback error:`, e);
      }
    }
  };

  /** Assigned by the `transport.subscribe` call below, before any message can arrive. */
  let unsubscribe: () => void = () => {};

  const finish = (): void => {
    finished = true;
    for (const r of doneResolvers) {r();}
    doneResolvers.length = 0;
    unsubscribe();
  };

  const waitDone = (): Promise<void> => (finished ? Promise.resolve() : new Promise<void>((resolve) => doneResolvers.push(resolve)));

  // VS Code: a one-shot getter (buffered mode) needs more than the cap: kill the job and end it with an `error` event.
  const failOverCap = (stream: 'stdout' | 'stderr'): void => {
    if (finished) {return;}
    transport.send(RunnerChannel.kill, { jobId });
    errorMessage = bufferCapMessage(stream, options.maxBufferedBytes ?? 0);
    stdoutChunks.length = 0;
    stderrChunks.length = 0;
    finish();
    notify(errorCbs, 'error', { message: errorMessage });
  };

  const ensureBufferable = (): void => {
    if (mode === 'streaming') {
      throw new Error(
        'ExecuteHandle is in streaming mode; getText/getJson/getBytes are unavailable once a stdout/stderr listener is attached',
      );
    }
    mode = 'buffered';
    // VS Code: idle mode already dropped what it could not keep, so the one-shot result cannot be complete.
    if (overflowed.stdout) {failOverCap('stdout');}
    else if (overflowed.stderr) {failOverCap('stderr');}
  };

  unsubscribe = transport.subscribe((channel, msg) => {
    if (channel === RunnerChannel.stdout || channel === RunnerChannel.stderr) {
      const isStdout = channel === RunnerChannel.stdout;
      const chunk = (msg as RunnerChunkMsg).chunk;
      if (mode === 'streaming') {
        notify(isStdout ? stdoutCbs : stderrCbs, 'stream', chunk);
      } else {
        // VS Code: cap what is retained (the original is `(isStdout ? stdoutChunks : stderrChunks).push(chunk)`).
        const stream = isStdout ? 'stdout' : 'stderr';
        const cap = options.maxBufferedBytes;
        if (overflowed[stream]) {return;}
        if (cap !== undefined && retained[stream] + chunk.length > cap) {
          if (mode === 'buffered') {
            failOverCap(stream);
          } else {
            (isStdout ? stdoutChunks : stderrChunks).length = 0;
            retained[stream] = 0;
            overflowed[stream] = true;
          }
          return;
        }
        retained[stream] += chunk.length;
        (isStdout ? stdoutChunks : stderrChunks).push(chunk);
      }
    } else if (channel === RunnerChannel.exit) {
      if (finished) {return;}
      const m = msg as RunnerExitMsg;
      exitInfo = { code: m.code, signal: m.signal };
      finish();
      notify(exitCbs, 'exit', exitInfo);
    } else if (channel === RunnerChannel.error) {
      if (finished) {return;}
      errorMessage = (msg as RunnerErrorMsg).message;
      finish();
      notify(errorCbs, 'error', { message: errorMessage });
    }
  });

  transport.send(RunnerChannel.start, { jobId, ...start });

  const handle: IExecuteHandle = {
    jobId,

    // -- Streaming / lifecycle events -------------------------------------

    on(event: 'stdout' | 'stderr' | 'exit' | 'error', cb: (arg: never) => void): () => void {
      if (event === 'stdout' || event === 'stderr') {
        if (mode === 'buffered') {
          throw new Error(
            'ExecuteHandle is in buffered mode; cannot attach a stdout/stderr listener after getText/getJson/getBytes',
          );
        }
        mode = 'streaming';
        const cbs = event === 'stdout' ? stdoutCbs : stderrCbs;
        const streamCb = cb as unknown as (chunk: Uint8Array) => void;
        cbs.push(streamCb);
        // Replay any chunks that arrived before this listener attached, then go live.
        const buffered = event === 'stdout' ? stdoutChunks : stderrChunks;
        for (const chunk of buffered) {streamCb(chunk);}
        buffered.length = 0;
        retained[event] = 0; // VS Code: nothing is retained any more
        return () => {
          const i = cbs.indexOf(streamCb);
          if (i >= 0) {cbs.splice(i, 1);}
        };
      }

      if (event === 'exit') {
        const exitCb = cb as unknown as (info: IExitInfo) => void;
        if (finished) {
          if (exitInfo) {exitCb(exitInfo);}
          return () => {};
        }
        exitCbs.push(exitCb);
        return () => {
          const i = exitCbs.indexOf(exitCb);
          if (i >= 0) {exitCbs.splice(i, 1);}
        };
      }

      // event === "error"
      const errorCb = cb as unknown as (err: IExecuteError) => void;
      if (finished) {
        if (errorMessage !== null) {errorCb({ message: errorMessage });}
        return () => {};
      }
      errorCbs.push(errorCb);
      return () => {
        const i = errorCbs.indexOf(errorCb);
        if (i >= 0) {errorCbs.splice(i, 1);}
      };
    },

    // -- One-shot consumers ------------------------------------------------

    async getBytes(): Promise<Uint8Array> {
      ensureBufferable();
      await waitDone();
      if (errorMessage !== null) {throw new Error(errorMessage);}
      return concatChunks(stdoutChunks);
    },

    async getText(): Promise<string> {
      const bytes = await handle.getBytes();
      return new TextDecoder().decode(bytes);
    },

    async getJson<T = unknown>(pattern?: RegExp): Promise<T> {
      ensureBufferable();
      await waitDone();
      const code = exitInfo?.code ?? null;
      if (errorMessage !== null) {
        throw new RunnerError(errorMessage, code, stderrText());
      }
      if (code !== null && code !== 0) {
        throw new RunnerError(`Command exited with code ${code}`, code, stderrText());
      }
      let text = new TextDecoder().decode(concatChunks(stdoutChunks));
      if (pattern) {
        const match = lastMatch(text, pattern);
        if (!match) {
          throw new RunnerError(`Result pattern ${pattern} not found in output`, code, stderrText());
        }
        text = match[1] ?? match[0];
      }
      try {
        return JSON.parse(text) as T;
      } catch (e) {
        throw new RunnerError(`Failed to parse JSON output: ${errMessage(e)}`, code, stderrText());
      }
    },

    // -- Input / lifecycle -------------------------------------------------

    write(data: string | Uint8Array): void {
      if (finished) {return;}
      transport.send(RunnerChannel.stdin, { jobId, data });
    },

    endStdin(): void {
      if (finished) {return;}
      transport.send(RunnerChannel.endStdin, { jobId });
    },

    kill(signal?: string): void {
      if (finished) {return;}
      transport.send(RunnerChannel.kill, { jobId, signal });
    },
  };

  return handle;
}
