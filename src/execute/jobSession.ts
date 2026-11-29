// The `window.persephone.execute` jobs of one panel (US-042): caps, id registry, grant checks, command / cwd / env
// resolution, the runner, coalesced raw output with ack-based flow control, kill and lifetime. Pure: no `vscode` import
// (the spawn function, the killer and the file probe are injectable).
import type * as childProcess from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import { TextDecoder } from 'node:util';
import type { BridgeLog } from '../bridge/boardBridge';
import { BridgeFailure, PERSEPHONE_EXECUTE_EVENT, type PersephoneExecuteEvent, type PersephoneJobInfo } from '../bridge/protocol';
import { permissionDeniedMessage } from '../permissions/effectiveGrant';
import { ChunkBatcher } from './chunkBatcher';
import { buildJobEnv, type EnvMap } from './childEnv';
import { describeRun, formatExit, LineLogger } from './commandLog';
import { JOB_WINDOW_HIGH, JOB_WINDOW_LOW, MAX_JOBS_PER_PANEL } from './executeLimits';
import { FlowWindow } from './flowWindow';
import type { JobRequest } from './jobRequest';
import { validSignal } from './killPlan';
import { parseLinuxDirectCommand } from './linuxCommandLine';
import type { ProcessRegistry, TrackedRun } from './processRegistry';
import { ProcessRunner, type SpawnSpec, type TreeKiller } from './processRunner';
import type { OutputStream } from './streamCapture';

export interface JobSessionDeps {
  boardName: string;
  registry: ProcessRegistry;
  /** Host -> webview event sink. */
  post(event: string, data: unknown): void;
  /** Live `execute` grant check: at start, at stdin, and as a backstop on every output flush. */
  isAllowed(): boolean;
  /** Why the grant is missing, for the output channel only (the board always sees Persephone's text). */
  explainDenial?(): string;
  log: BridgeLog;
  /** The board folder on disk; undefined for a board that is not on the local disk. */
  boardFolder: string | undefined;
  /** `PERSEPHONE_BOARD_DATA`; undefined: the variable is not set. */
  boardDataPath?: string;
  platform?: NodeJS.Platform;
  spawn?: typeof childProcess.spawn;
  killer?: TreeKiller;
  /** The program that runs Node scripts (default `process.execPath`, the Electron binary in VS Code). */
  nodeProgram?: string;
  baseEnv?: EnvMap;
  /** Test seam: is this path a file (default `fs.stat`). */
  isFile?(path: string): Promise<boolean>;
  flushMs?: number;
  windowHigh?: number;
  windowLow?: number;
  /** Encode output chunks as base64 text instead of `Uint8Array`. */
  bytesAsBase64?: boolean;
}

interface JobRecord extends TrackedRun {
  jobId: string;
  command: string;
  name: string | undefined;
  cancelled: boolean;
  /** No events for this job (page reload: the new page may reuse the id). */
  silent: boolean;
  runner: ProcessRunner | undefined;
  window: FlowWindow | undefined;
  /** stdin / end / kill that arrived before the process existed (the page fires them right after `start`). */
  queued: Array<(runner: ProcessRunner) => void>;
  /** `runner.start()` was called: the child object exists. */
  started: boolean;
}

async function defaultIsFile(path: string): Promise<boolean> {
  try {
    return (await nodeFs.stat(path)).isFile();
  } catch {
    return false;
  }
}

export class JobSession {
  private readonly jobs = new Map<string, JobRecord>();
  private disposed = false;

  constructor(private readonly deps: JobSessionDeps) {}

  /** Resolves once the process exists. A rejection is the handle's `error` event (its message is the event text). */
  async start(request: JobRequest): Promise<Record<string, never>> {
    const { deps } = this;
    if (this.disposed) {
      throw new BridgeFailure('io-error', 'The board panel is closing.');
    }
    if (!deps.isAllowed()) {
      deps.log.warn(`[${deps.boardName}] execute #${request.jobId} refused: ${deps.explainDenial?.() ?? 'execute is not granted'}`);
      throw new BridgeFailure('permission-denied', permissionDeniedMessage('execute'));
    }
    if (this.jobs.has(request.jobId)) {
      throw new BridgeFailure('invalid-params', `A job with id "${request.jobId}" is already running.`);
    }
    if (this.jobs.size >= MAX_JOBS_PER_PANEL) {
      throw new BridgeFailure('limit-exceeded', `Too many running processes (${MAX_JOBS_PER_PANEL}) in this board (VS Code limit).`);
    }
    if (deps.registry.isFull) {
      throw new BridgeFailure('limit-exceeded', 'Too many running processes in VS Code (VS Code limit).');
    }
    const folder = deps.boardFolder;
    if (folder === undefined) {
      throw new BridgeFailure('not-found', 'Processes need a board folder on the local disk.');
    }
    const platform = deps.platform ?? process.platform;
    const cwd = request.cwd === undefined ? folder : nodePath.resolve(folder, request.cwd);
    const script = request.node ? nodePath.resolve(folder, request.command) : undefined;
    const record: JobRecord = {
      jobId: request.jobId,
      command: script ?? request.command,
      name: request.name,
      cancelled: false,
      silent: false,
      runner: undefined,
      window: undefined,
      queued: [],
      started: false,
      kill: ({ sync }) => {
        record.cancelled = true;
        if (sync) {
          record.runner?.killSync();
        } else {
          record.runner?.cancel();
        }
      },
    };
    // Registered before the first await, so a `killAll` that arrives during the file probe flags this job.
    this.jobs.set(request.jobId, record);
    deps.registry.track(record);
    const release = (): void => {
      if (this.jobs.get(request.jobId) === record) {
        this.jobs.delete(request.jobId);
      }
      deps.registry.untrack(record);
    };

    let spec: SpawnSpec;
    try {
      if (script !== undefined && !(await (deps.isFile ?? defaultIsFile)(script))) {
        throw new BridgeFailure('not-found', `Node script not found: ${script}`);
      }
      spec = this.buildSpec(request, script, cwd, platform);
    } catch (error) {
      release();
      deps.log.warn(`[${deps.boardName}] execute #${request.jobId} refused: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
    if (record.cancelled || this.disposed) {
      release();
      return {};
    }

    const lines = deps.log.debug
      ? new LineLogger(
          (stream, line) => deps.log.debug?.(`[${deps.boardName}] #${request.jobId} ${stream === 'stdout' ? 'out' : 'err'}| ${line}`),
          (message) => deps.log.debug?.(`[${deps.boardName}] #${request.jobId} ${message}`),
        )
      : undefined;
    const decoders: Record<OutputStream, TextDecoder> = { stdout: new TextDecoder(), stderr: new TextDecoder() };
    const bytes = { stdout: 0, stderr: 0 };
    const batcher = new ChunkBatcher(
      (stream, chunk) => {
        if (!deps.isAllowed()) {
          deps.log.warn(`[${deps.boardName}] execute #${request.jobId}: execute grant is gone, killing the job`);
          record.kill({ sync: false });
          return;
        }
        if (record.silent || this.disposed) {
          return;
        }
        record.window?.posted(chunk.length);
        const event: PersephoneExecuteEvent = {
          jobId: request.jobId,
          kind: stream,
          chunk: deps.bytesAsBase64 ? Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString('base64') : chunk,
        };
        deps.post(PERSEPHONE_EXECUTE_EVENT, event);
      },
      { flushMs: deps.flushMs },
    );
    const runner = new ProcessRunner(spec, {
      spawn: deps.spawn,
      platform,
      killer: deps.killer,
      log: { warn: (message) => deps.log.warn(`[${deps.boardName}] #${request.jobId} ${message}`), debug: deps.log.debug?.bind(deps.log) },
      onChunk: (stream, chunk) => {
        bytes[stream] += chunk.length;
        lines?.feed(stream, decoders[stream].decode(chunk, { stream: true }));
        batcher.add(stream, chunk);
      },
    });
    record.runner = runner;
    record.window = new FlowWindow(
      { pause: () => runner.pauseStreams(), resume: () => runner.resumeStreams() },
      deps.windowHigh ?? JOB_WINDOW_HIGH,
      deps.windowLow ?? JOB_WINDOW_LOW,
    );
    deps.log.info(
      describeRun({
        boardName: deps.boardName,
        id: request.jobId,
        kind: request.node ? 'node' : request.shell === false ? 'program' : 'shell',
        program: script ?? request.command,
        args: request.node ? request.args : [],
        cwd,
        envNames: Object.keys(request.env),
        inputBytes: 0,
      }),
    );
    void runner.done.then((result) => {
      if (!runner.hasSpawned) {
        return; // spawn failed: `start` rejects and logs, there is no job to report
      }
      batcher.flush();
      lines?.feed('stdout', decoders.stdout.decode());
      lines?.feed('stderr', decoders.stderr.decode());
      lines?.flush();
      release();
      deps.log.info(
        formatExit({
          boardName: deps.boardName,
          id: request.jobId,
          exitCode: result.exitCode,
          signal: result.signal,
          durationMs: result.durationMs,
          stdoutBytes: bytes.stdout,
          stderrBytes: bytes.stderr,
          timedOut: false,
          cancelled: record.cancelled,
          stdoutTruncated: false,
          stderrTruncated: false,
        }),
      );
      batcher.dispose();
      if (!record.silent && !this.disposed) {
        const event: PersephoneExecuteEvent = {
          jobId: request.jobId,
          kind: 'exit',
          code: result.exitCode,
          signal: request.node ? null : result.signal,
        };
        deps.post(PERSEPHONE_EXECUTE_EVENT, event);
      }
    });
    try {
      const starting = runner.start();
      record.started = true;
      for (const operation of record.queued.splice(0)) {
        operation(runner);
      }
      await starting;
      return {};
    } catch (error) {
      batcher.dispose();
      release();
      throw new BridgeFailure('io-error', error instanceof Error ? error.message : String(error));
    }
  }

  /** Writes to the job's stdin. Dropped without the grant, and for an unknown id. */
  stdin(jobId: string, data: string | Uint8Array): void {
    if (this.deps.isAllowed()) {
      this.whenRunner(jobId, (runner) => runner.write(data));
    }
  }

  endStdin(jobId: string): void {
    if (this.deps.isAllowed()) {
      this.whenRunner(jobId, (runner) => runner.endStdin());
    }
  }

  /** Board-initiated kill: one tree signal, no escalation, no grant needed (cleanup must survive a revoke). */
  kill(jobId: string, signal?: unknown): void {
    const valid = validSignal(signal);
    if (signal !== undefined && signal !== null && valid === undefined && this.jobs.has(jobId)) {
      this.deps.log.warn(`[${this.deps.boardName}] execute #${jobId}: unknown signal ignored, using SIGTERM`);
    }
    this.whenRunner(jobId, (runner) => runner.signalTree(valid));
  }

  /** Runs `operation` now, or once the job's process exists (an operation for an unknown job is dropped). */
  private whenRunner(jobId: string, operation: (runner: ProcessRunner) => void): void {
    const record = this.jobs.get(jobId);
    if (!record) {
      return;
    }
    if (record.started) {
      operation(record.runner as ProcessRunner);
    } else {
      record.queued.push(operation);
    }
  }

  /** The page consumed `bytes` of output of this job. */
  ack(jobId: string, bytes: number): void {
    this.jobs.get(jobId)?.window?.acknowledged(bytes);
  }

  /** The live jobs of this panel (the page has no other way to find them after it lost a handle). */
  list(): PersephoneJobInfo[] {
    return [...this.jobs.values()].map((record) =>
      record.name === undefined ? { jobId: record.jobId, command: record.command } : { jobId: record.jobId, command: record.command, name: record.name },
    );
  }

  /** Kills every job of this panel. `silent` (page reload): no events, the ids are free at once. */
  killAll(reason: string, options: { silent?: boolean } = {}): void {
    if (this.jobs.size === 0) {
      return;
    }
    this.deps.log.info(`[${this.deps.boardName}] execute: killing ${this.jobs.size} job(s) (${reason})`);
    for (const record of [...this.jobs.values()]) {
      record.silent = options.silent === true;
      record.kill({ sync: false });
    }
    this.jobs.clear();
  }

  /**
   * Page reload while the board is busy: the jobs live on without the page. They turn silent (no output, no exit event; the
   * new page re-finds them with `list()` and controls them with `kill` / `stdin`), and their flow window is released so a
   * paused stream cannot block forever on acknowledgements that never come. A job that exits later frees its id and its caps.
   */
  detachAll(reason: string): void {
    if (this.jobs.size === 0) {
      return;
    }
    this.deps.log.info(`[${this.deps.boardName}] execute: keeping ${this.jobs.size} job(s) (${reason}, board busy)`);
    for (const record of this.jobs.values()) {
      record.silent = true;
      record.window?.release();
    }
  }

  dispose(): void {
    this.killAll('panel closed', { silent: true });
    this.disposed = true;
  }

  private buildSpec(request: JobRequest, script: string | undefined, cwd: string, platform: NodeJS.Platform): SpawnSpec {
    const env = buildJobEnv(this.deps.baseEnv ?? process.env, request.env, {
      kind: request.node ? 'node' : 'program',
      platform,
      boardDataPath: this.deps.boardDataPath,
    });
    const common = { cwd, env, timeoutMs: 0, bare: false, interactive: true as const };
    if (script !== undefined) {
      return { ...common, file: this.deps.nodeProgram ?? process.execPath, args: [script, ...request.args], shell: false };
    }
    if (request.shell === false && platform === 'linux') {
      let words: string[];
      try {
        words = parseLinuxDirectCommand(request.command);
      } catch (error) {
        throw new BridgeFailure('invalid-params', error instanceof Error ? error.message : String(error));
      }
      return { ...common, file: words[0], args: words.slice(1), shell: false };
    }
    return { ...common, file: request.command, args: [], shell: request.shell };
  }
}
