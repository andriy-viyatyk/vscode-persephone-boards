// The runs of one panel: caps, id registry, cancel, kill-all, output batching, events and logging. Pure: no
// `vscode` import (the spawn function and the killer are injectable).
import type * as childProcess from 'node:child_process';
import type { BridgeLog } from '../bridge/boardBridge';
import {
  BridgeFailure,
  EXECUTE_EXIT_EVENT,
  EXECUTE_OUTPUT_EVENT,
  type BoardExecuteInfo,
  type BoardExecuteResult,
} from '../bridge/protocol';
import { describeRun, formatExit, LineLogger } from './commandLog';
import { buildChildEnv, type EnvMap } from './childEnv';
import { DEFAULT_TIMEOUT_MS, MAX_OUTPUT_BYTES, MAX_RUNS_PER_PANEL, MAX_TIMEOUT_MS } from './executeLimits';
import type { RunPaths } from './executePaths';
import type { RunRequest } from './executeRequest';
import type { ProcessRegistry, TrackedRun } from './processRegistry';
import { ProcessRunner, type RunnerResult, type SpawnSpec, type TreeKiller } from './processRunner';
import { OutputBatcher } from './streamCapture';

export interface ExecuteSessionDeps {
  boardName: string;
  registry: ProcessRegistry;
  /** Host -> webview event sink. */
  post(event: string, data: unknown): void;
  /** Live grant check, used as a backstop on every output flush. */
  isAllowed(): boolean;
  log: BridgeLog;
  /** Paths of a request, already checked (`resolveRunPaths`). */
  resolve(request: RunRequest): Promise<RunPaths>;
  /** Names of the open workspace folders. */
  folders(): readonly string[];
  platform?: NodeJS.Platform;
  spawn?: typeof childProcess.spawn;
  killer?: TreeKiller;
  /** The program that runs Node scripts (default `process.execPath`, the Electron binary in VS Code). */
  nodeProgram?: string;
  baseEnv?: EnvMap;
  flushMs?: number;
  maxOutputBytes?: number;
}

interface RunRecord extends TrackedRun {
  id: string;
  cancelled: boolean;
  /** No events for this run (page reload: the new page may reuse the id). */
  silent: boolean;
  runner: ProcessRunner | undefined;
}

export class ExecuteSession {
  private readonly runs = new Map<string, RunRecord>();
  private disposed = false;

  constructor(private readonly deps: ExecuteSessionDeps) {}

  info(): BoardExecuteInfo {
    const platform = this.deps.platform ?? process.platform;
    const folders = [...this.deps.folders()];
    return {
      platform,
      shell: platform === 'win32' ? 'cmd.exe' : '/bin/sh',
      hasWorkspace: folders.length > 0,
      multiRoot: folders.length > 1,
      folders,
      defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
      maxTimeoutMs: MAX_TIMEOUT_MS,
      maxOutputBytes: this.deps.maxOutputBytes ?? MAX_OUTPUT_BYTES,
      maxConcurrent: MAX_RUNS_PER_PANEL,
    };
  }

  /** Answers when the process exists (`pid`), or `{ pid: null }` when it was cancelled before it could start. */
  async start(request: RunRequest): Promise<{ pid: number | null }> {
    const { deps } = this;
    if (this.disposed) {
      throw new BridgeFailure('io-error', 'the board panel is closing');
    }
    if (this.runs.has(request.id)) {
      throw new BridgeFailure('invalid-params', `a run with id "${request.id}" is already active`);
    }
    if (this.runs.size >= MAX_RUNS_PER_PANEL) {
      throw new BridgeFailure('limit-exceeded', `too many running processes (${MAX_RUNS_PER_PANEL})`);
    }
    if (deps.registry.isFull) {
      throw new BridgeFailure('limit-exceeded', 'too many running processes in VS Code');
    }
    // Registered before the first await, so a `cancel` that arrives while the paths are resolved flags this run.
    const record: RunRecord = {
      id: request.id,
      cancelled: false,
      silent: false,
      runner: undefined,
      kill: ({ sync }) => {
        record.cancelled = true;
        if (sync) {
          record.runner?.killSync();
        } else {
          record.runner?.cancel();
        }
      },
    };
    this.runs.set(request.id, record);
    deps.registry.track(record);
    const release = (): void => {
      if (this.runs.get(request.id) === record) {
        this.runs.delete(request.id);
      }
      deps.registry.untrack(record);
    };

    let paths: RunPaths;
    try {
      paths = await deps.resolve(request);
    } catch (error) {
      release();
      deps.log.warn(`[${deps.boardName}] execute #${request.id} refused: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
    if (record.cancelled || this.disposed) {
      release();
      deps.log.info(`[${deps.boardName}] execute #${request.id} cancelled before start`);
      this.postExit(record, {
        exitCode: null,
        signal: null,
        timedOut: false,
        cancelled: true,
        stdoutTruncated: false,
        stderrTruncated: false,
        durationMs: 0,
      });
      return { pid: null };
    }

    const platform = deps.platform ?? process.platform;
    const spec = this.buildSpec(request, paths, platform);
    const batcher = new OutputBatcher(
      (stream, text) => {
        if (!deps.isAllowed()) {
          deps.log.warn(`[${deps.boardName}] execute #${request.id}: execute grant is gone, killing the run`);
          record.kill({ sync: false });
          return;
        }
        if (!record.silent && !this.disposed) {
          deps.post(EXECUTE_OUTPUT_EVENT, { id: request.id, stream, text });
        }
      },
      { flushMs: deps.flushMs },
    );
    const lines = new LineLogger(
      (stream, line) => deps.log.debug?.(`[${deps.boardName}] #${request.id} ${stream === 'stdout' ? 'out' : 'err'}| ${line}`),
      (message) => deps.log.debug?.(`[${deps.boardName}] #${request.id} ${message}`),
    );
    const runner = new ProcessRunner(spec, {
      spawn: deps.spawn,
      platform,
      killer: deps.killer,
      maxOutputBytes: deps.maxOutputBytes,
      log: { warn: (message) => deps.log.warn(`[${deps.boardName}] #${request.id} ${message}`), debug: deps.log.debug?.bind(deps.log) },
      onOutput: (stream, text) => {
        lines.feed(stream, text);
        batcher.add(stream, text);
      },
    });
    record.runner = runner;
    deps.log.info(
      describeRun({
        boardName: deps.boardName,
        id: request.id,
        kind: request.shell ? 'shell' : request.kind,
        program: request.shell ? (request.command ?? '') : (request.script ?? request.command ?? ''),
        args: request.args,
        cwd: paths.cwdBoardPath,
        envNames: Object.keys(request.env),
        inputBytes: request.input === undefined ? 0 : Buffer.byteLength(request.input, 'utf8'),
      }),
    );
    // `done` is awaited by nobody else: it settles for every started runner, also after a failed spawn.
    void runner.done.then((result) => {
      if (!runner.hasSpawned) {
        return; // spawn failed: `start` rejects and logs, there is no run to report
      }
      batcher.flush();
      lines.flush();
      release();
      deps.log.info(
        formatExit({
          boardName: deps.boardName,
          id: request.id,
          exitCode: result.exitCode,
          signal: result.signal,
          durationMs: result.durationMs,
          stdoutBytes: result.stdoutBytes,
          stderrBytes: result.stderrBytes,
          timedOut: result.timedOut,
          cancelled: result.cancelled || record.cancelled,
          stdoutTruncated: result.stdoutTruncated,
          stderrTruncated: result.stderrTruncated,
        }),
      );
      batcher.dispose();
      this.postExit(record, { ...publicResult(result), cancelled: result.cancelled || record.cancelled });
    });
    if (record.cancelled) {
      runner.cancel();
    }
    try {
      const pid = await runner.start();
      return { pid: pid ?? null };
    } catch (error) {
      batcher.dispose();
      release();
      throw error;
    }
  }

  /** Idempotent. False for an unknown id or a run that already ended. */
  cancel(id: string): boolean {
    const record = this.runs.get(id);
    if (!record) {
      return false;
    }
    record.cancelled = true;
    record.runner?.cancel();
    return true;
  }

  /**
   * Kills every run of this panel. `silent` (page reload): no `execute.exit` is posted, because the new page may
   * allocate the same ids again; the ids are free at once.
   */
  killAll(reason: string, options: { silent?: boolean } = {}): void {
    if (this.runs.size === 0) {
      return;
    }
    this.deps.log.info(`[${this.deps.boardName}] execute: killing ${this.runs.size} run(s) (${reason})`);
    for (const record of [...this.runs.values()]) {
      record.silent = options.silent === true;
      record.kill({ sync: false });
    }
    this.runs.clear();
  }

  dispose(): void {
    this.killAll('panel closed', { silent: true });
    this.disposed = true;
  }

  private postExit(record: RunRecord, result: BoardExecuteResult): void {
    if (record.silent || this.disposed) {
      return;
    }
    this.deps.post(EXECUTE_EXIT_EVENT, { id: record.id, result });
  }

  private buildSpec(request: RunRequest, paths: RunPaths, platform: NodeJS.Platform): SpawnSpec {
    const env = buildChildEnv(this.deps.baseEnv ?? process.env, request.env, {
      kind: request.kind === 'node' ? 'node' : 'program',
      platform,
    });
    const common = { cwd: paths.cwd, env, input: request.input, timeoutMs: request.timeoutMs };
    if (request.kind === 'node') {
      return {
        ...common,
        file: this.deps.nodeProgram ?? process.execPath,
        args: [paths.script ?? '', ...request.args],
        shell: false,
        bare: false,
      };
    }
    return { ...common, file: paths.program ?? '', args: request.shell ? [] : request.args, shell: request.shell, bare: paths.bare };
  }
}

function publicResult(result: RunnerResult): BoardExecuteResult {
  return {
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: result.timedOut,
    cancelled: result.cancelled,
    stdoutTruncated: result.stdoutTruncated,
    stderrTruncated: result.stderrTruncated,
    durationMs: Math.round(result.durationMs),
  };
}
