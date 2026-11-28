// The runner protocol names and the `execute()` handle contract, copied from Persephone (`ipc/runner-channels.ts:17-186`) and
// its `shared/utils.ts` helpers, so `executeHandle.ts` (a copy of `shared/execute-handle.ts`) stays a line-for-line twin.
// The channel names are only labels here: they never cross this extension's wire. DOM-free.

export enum RunnerChannel {
  // caller -> host
  start = 'runner:start',
  stdin = 'runner:stdin',
  endStdin = 'runner:end-stdin',
  kill = 'runner:kill',
  // host -> caller
  stdout = 'runner:stdout',
  stderr = 'runner:stderr',
  exit = 'runner:exit',
  error = 'runner:error',
}

/** Spawn options carried on a {@link RunnerStartMsg}. */
export interface RunnerSpawnOptions {
  cwd?: string;
  env?: Record<string, string>;
  shell?: boolean | string;
  name?: string;
}

export interface RunnerStartMsg {
  jobId: string;
  command: string;
  args?: string[];
  node?: boolean;
  opts?: RunnerSpawnOptions;
}
export interface RunnerStdinMsg {
  jobId: string;
  data: string | Uint8Array;
}
export interface RunnerJobMsg {
  jobId: string;
}
export interface RunnerKillMsg {
  jobId: string;
  signal?: string;
}
export interface RunnerChunkMsg {
  jobId: string;
  chunk: Uint8Array;
}
export interface RunnerExitMsg {
  jobId: string;
  code: number | null;
  signal: string | null;
}
export interface RunnerErrorMsg {
  jobId: string;
  message: string;
}

export type RunnerOutboundChannel = RunnerChannel.start | RunnerChannel.stdin | RunnerChannel.endStdin | RunnerChannel.kill;
export type RunnerOutboundMsg = RunnerStartMsg | RunnerStdinMsg | RunnerJobMsg | RunnerKillMsg;

export type RunnerInboundChannel = RunnerChannel.stdout | RunnerChannel.stderr | RunnerChannel.exit | RunnerChannel.error;
export type RunnerInboundMsg = RunnerChunkMsg | RunnerExitMsg | RunnerErrorMsg;

/** Options for `execute()`. */
export interface IExecuteOptions {
  cwd?: string;
  env?: Record<string, string>;
  shell?: boolean | string;
  name?: string;
}

/** Information about how a process ended. */
export interface IExitInfo {
  code: number | null;
  signal: string | null;
}

/** Spawn-level failure (the executable could not be started / run). */
export interface IExecuteError {
  message: string;
}

export interface IExecuteHandle {
  readonly jobId: string;
  on(event: 'stdout' | 'stderr', cb: (chunk: Uint8Array) => void): () => void;
  on(event: 'exit', cb: (info: IExitInfo) => void): () => void;
  on(event: 'error', cb: (err: IExecuteError) => void): () => void;
  getText(): Promise<string>;
  getJson<T = unknown>(pattern?: RegExp): Promise<T>;
  getBytes(): Promise<Uint8Array>;
  write(data: string | Uint8Array): void;
  endStdin(): void;
  kill(signal?: string): void;
}

/** Best-effort human-readable message for an unknown catch value (`shared/utils.ts`). */
export function errMessage(e: unknown, fallback = 'Unexpected error'): string {
  if (typeof e === 'string') {return e.trim() || fallback;}
  const message = (e as { message?: unknown } | null | undefined)?.message;
  if (typeof message === 'string' && message.trim()) {return message;}
  if (e === null || e === undefined) {return fallback;}
  const text = String(e);
  return text && text !== '[object Object]' ? text : fallback;
}

/** Join binary chunks into one buffer (`shared/utils.ts`). */
export function concatChunks(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) {total += c.length;}
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}
