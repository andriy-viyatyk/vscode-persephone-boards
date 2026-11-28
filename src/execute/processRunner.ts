// One child process: spawn, stdin, capped output, timeout, tree kill, result. Imports `node:child_process` only
// (no `vscode`); the spawn function and the killer are injectable for tests.
import * as childProcess from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { BridgeFailure } from '../bridge/protocol';
import { KILL_GRACE_MS, MAX_OUTPUT_BYTES, STREAM_CLOSE_GRACE_MS } from './executeLimits';
import { planKill, systemRootOf, type KillPlan } from './killPlan';
import { mapSpawnError } from './spawnErrors';
import { StreamCapture, type OutputStream } from './streamCapture';

/** `.cmd` / `.bat` (Windows also ignores trailing dots and spaces in a name). */
export function isWindowsScript(name: string): boolean {
  return /\.(cmd|bat)[. ]*$/i.test(name);
}

export interface SpawnSpec {
  /** Program, or (shell) the whole command line. */
  file: string;
  args: string[];
  /** `true`, or a shell program (interactive jobs only). */
  shell: boolean | string;
  /** The checked real path of the working folder. */
  cwd: string;
  env: Record<string, string>;
  input?: string;
  timeoutMs: number;
  /** The command is a bare name (only used for the Windows `.cmd` hint). */
  bare: boolean;
  /**
   * `persephone.execute` job (US-042): no timeout timer, stdin stays open (`write` / `endStdin`), raw `Buffer` chunks go to
   * `deps.onChunk` without decoding or capping, spawn failures keep the raw OS text, the post-`exit` stream grace is
   * re-armed per chunk and paused with the streams. Every other code path is unchanged when this is off.
   */
  interactive?: true;
}

export interface RunnerResult {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  cancelled: boolean;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  durationMs: number;
  stdoutBytes: number;
  stderrBytes: number;
}

/** Executes a kill plan against a child (production: `taskkill` / `process.kill`; tests inject a fake). */
export type TreeKiller = (plan: KillPlan, child: ChildProcess) => void;

export interface RunnerDeps {
  spawn?: typeof childProcess.spawn;
  platform?: NodeJS.Platform;
  /** Monotonic milliseconds. */
  now?: () => number;
  killer?: TreeKiller;
  /** Decoded output, in arrival order (not used by interactive runs). */
  onOutput?(stream: OutputStream, text: string): void;
  /** Interactive runs: the raw bytes of each chunk, in arrival order. */
  onChunk?(stream: OutputStream, chunk: Buffer): void;
  log?: { warn(message: string): void; debug?(message: string): void };
  maxOutputBytes?: number;
  killGraceMs?: number;
  streamCloseGraceMs?: number;
}

export const defaultKiller: TreeKiller = (plan, child) => {
  if (plan.kind === 'taskkill') {
    try {
      const killer = childProcess.spawn(plan.file, plan.args, { windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => void child.kill());
    } catch {
      child.kill();
    }
    return;
  }
  try {
    process.kill(plan.target, plan.signal);
  } catch (error) {
    if ((error as { code?: string }).code !== 'ESRCH') {
      child.kill();
    }
  }
};

export class ProcessRunner {
  /** Resolves once, when the run has ended; never rejects. */
  readonly done: Promise<RunnerResult>;

  private readonly platform: NodeJS.Platform;
  private readonly spawnFn: typeof childProcess.spawn;
  private readonly now: () => number;
  private readonly killer: TreeKiller;
  private readonly stdout: StreamCapture;
  private readonly stderr: StreamCapture;
  private child: ChildProcess | undefined;
  private startedAt = 0;
  private alive = false;
  private spawned = false;
  private finished = false;
  private timedOut = false;
  private cancelled = false;
  private termSent = false;
  private exited = false;
  private paused = false;
  private exitCode: number | null = null;
  private exitSignal: string | null = null;
  private timeoutTimer: ReturnType<typeof setTimeout> | undefined;
  private graceTimer: ReturnType<typeof setTimeout> | undefined;
  private closeTimer: ReturnType<typeof setTimeout> | undefined;
  private resolveDone!: (result: RunnerResult) => void;

  constructor(
    private readonly spec: SpawnSpec,
    private readonly deps: RunnerDeps,
  ) {
    this.platform = deps.platform ?? process.platform;
    this.spawnFn = deps.spawn ?? childProcess.spawn;
    this.now = deps.now ?? (() => performance.now());
    this.killer = deps.killer ?? defaultKiller;
    this.stdout = new StreamCapture(deps.maxOutputBytes ?? MAX_OUTPUT_BYTES);
    this.stderr = new StreamCapture(deps.maxOutputBytes ?? MAX_OUTPUT_BYTES);
    this.done = new Promise<RunnerResult>((resolve) => (this.resolveDone = resolve));
  }

  /** Spawns. Resolves with the pid once the process exists; rejects with a `BridgeFailure` when it could not start. */
  start(): Promise<number | undefined> {
    const { spec } = this;
    if (!spec.interactive && this.platform === 'win32' && !spec.shell && isWindowsScript(spec.file)) {
      this.finishUnstarted();
      return Promise.reject(new BridgeFailure('invalid-params', 'scripts (.cmd/.bat) cannot run without a shell; pass shell: true'));
    }
    return new Promise<number | undefined>((resolve, reject) => {
      let child: ChildProcess;
      try {
        child = this.spawnFn(spec.file, spec.args, {
          cwd: spec.cwd,
          env: spec.env,
          shell: spec.shell,
          windowsHide: true,
          detached: this.platform !== 'win32',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (error) {
        this.deps.log?.warn(`spawn failed: ${error instanceof Error ? error.message : String(error)}`);
        this.finishUnstarted();
        reject(this.spawnFailure(error));
        return;
      }
      this.child = child;
      this.startedAt = this.now();
      this.alive = true;
      child.on('error', (error) => {
        if (!this.spawned) {
          this.deps.log?.warn(`spawn failed: ${error.message}`);
          this.alive = false;
          this.finishUnstarted();
          reject(this.spawnFailure(error));
          return;
        }
        this.deps.log?.debug?.(`process error: ${error.message}`);
      });
      child.on('spawn', () => {
        this.spawned = true;
        if (!spec.interactive) {
          this.timeoutTimer = setTimeout(() => {
            this.timedOut = true;
            this.killTree();
          }, spec.timeoutMs);
        }
        if (this.cancelled) {
          this.killTree();
        }
        resolve(child.pid);
      });
      child.on('exit', (code, signal) => {
        this.alive = false;
        this.exitCode = code;
        this.exitSignal = signal;
        this.exited = true;
        this.armCloseGrace();
      });
      child.on('close', () => {
        this.finish();
      });
      this.wireStream(child, 'stdout', this.stdout);
      this.wireStream(child, 'stderr', this.stderr);
      // EPIPE (the child exited without reading its stdin) must never become an uncaught exception.
      child.stdin?.on('error', (error) => this.deps.log?.debug?.(`stdin error: ${error.message}`));
      try {
        if (spec.interactive) {
          return; // stdin stays open: the board writes and closes it
        }
        if (spec.input !== undefined && spec.input.length > 0) {
          child.stdin?.end(spec.input, 'utf8');
        } else {
          child.stdin?.end();
        }
      } catch (error) {
        this.deps.log?.debug?.(`stdin write failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }

  /** Interactive runs: writes to the child's stdin; a closed or broken pipe is ignored. */
  write(data: string | Uint8Array): void {
    const stdin = this.child?.stdin;
    if (!stdin || stdin.destroyed || stdin.writableEnded || this.finished) {
      return;
    }
    try {
      stdin.write(data);
    } catch (error) {
      this.deps.log?.debug?.(`stdin write failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Interactive runs: closes the child's stdin. */
  endStdin(): void {
    const stdin = this.child?.stdin;
    if (!stdin || stdin.destroyed || stdin.writableEnded) {
      return;
    }
    try {
      stdin.end();
    } catch (error) {
      this.deps.log?.debug?.(`stdin end failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * A board-requested kill: ONE tree signal, no escalation (Persephone's `treeKill`). POSIX sends `signal` (default
   * SIGTERM) to the group; Windows ignores it (`taskkill /T /F`).
   */
  signalTree(signal?: NodeJS.Signals): boolean {
    const child = this.child;
    if (!child || !this.alive || this.finished || child.pid === undefined) {
      return false;
    }
    const plan = planKill(child.pid, this.platform, systemRootOf(process.env), 'custom', signal);
    if (!plan) {
      child.kill();
      return true;
    }
    this.killer(plan, child);
    return true;
  }

  /** Interactive runs: stops reading the child's pipes (the OS then blocks the child: lossless flow control). */
  pauseStreams(): void {
    this.paused = true;
    this.child?.stdout?.pause();
    this.child?.stderr?.pause();
  }

  resumeStreams(): void {
    this.paused = false;
    this.child?.stdout?.resume();
    this.child?.stderr?.resume();
    this.armCloseGrace();
  }

  /** The process existed (false after a failed spawn). */
  get hasSpawned(): boolean {
    return this.spawned;
  }

  /** Kills the tree and marks the run cancelled. False when the run already ended. */
  cancel(): boolean {
    if (this.finished || (this.spawned && !this.alive)) {
      return false;
    }
    this.cancelled = true;
    if (this.spawned) {
      this.killTree();
    }
    return true;
  }

  /** Synchronous kill for deactivation (Windows waits for `taskkill`; POSIX sends SIGKILL to the group). */
  killSync(): void {
    const pid = this.child?.pid;
    if (this.finished || !this.alive || pid === undefined) {
      return;
    }
    this.cancelled = true;
    const plan = planKill(pid, this.platform, systemRootOf(process.env), 'kill');
    if (!plan) {
      return;
    }
    try {
      if (plan.kind === 'taskkill') {
        childProcess.spawnSync(plan.file, plan.args, { windowsHide: true, timeout: 5000, stdio: 'ignore' });
      } else {
        process.kill(plan.target, plan.signal);
      }
    } catch {
      // The process is gone or cannot be signalled: nothing more to do at shutdown.
    }
  }

  private wireStream(child: ChildProcess, name: OutputStream, capture: StreamCapture): void {
    const stream = child[name];
    stream?.on('data', (chunk: Buffer) => {
      if (this.spec.interactive) {
        this.deps.onChunk?.(name, chunk);
        this.armCloseGrace(true);
        return;
      }
      const text = capture.push(chunk);
      if (text.length > 0) {
        this.deps.onOutput?.(name, text);
      }
    });
    stream?.on('error', (error) => this.deps.log?.debug?.(`${name} error: ${error.message}`));
  }

  /** Only while the run is live (our own flag, so a reused pid is never signalled). */
  private killTree(): void {
    const child = this.child;
    if (!child || !this.alive || child.pid === undefined) {
      return;
    }
    if (this.termSent) {
      return; // one kill per run: the grace timer escalates on POSIX
    }
    this.termSent = true;
    const systemRoot = systemRootOf(process.env);
    const term = planKill(child.pid, this.platform, systemRoot, 'term');
    if (!term) {
      child.kill();
      return;
    }
    this.killer(term, child);
    if (term.kind === 'signal' && this.graceTimer === undefined) {
      const pid = child.pid;
      this.graceTimer = setTimeout(() => {
        if (this.alive) {
          const hard = planKill(pid, this.platform, systemRoot, 'kill');
          if (hard) {
            this.killer(hard, child);
          }
        }
      }, this.deps.killGraceMs ?? KILL_GRACE_MS);
    }
  }

  /** A spawn failure: the fixed class text, or (interactive) the raw OS message as Persephone forwards it. */
  private spawnFailure(error: unknown): Error {
    if (this.spec.interactive) {
      return new Error(error instanceof Error ? error.message : String(error));
    }
    return mapSpawnError(error, { platform: this.platform, shell: Boolean(this.spec.shell), bare: this.spec.bare });
  }

  /**
   * After the real `exit`: a grandchild that holds the pipes open delays `close`, so the streams get a moment, then are cut.
   * Interactive runs re-arm it on every chunk (`rearm`) and never run it while the streams are paused.
   */
  private armCloseGrace(rearm = false): void {
    const child = this.child;
    if (!child || !this.exited || this.finished || this.paused) {
      return;
    }
    if (this.closeTimer !== undefined) {
      if (!rearm) {
        return;
      }
      clearTimeout(this.closeTimer);
    }
    this.closeTimer = setTimeout(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
      this.finish();
    }, this.deps.streamCloseGraceMs ?? STREAM_CLOSE_GRACE_MS);
  }

  private finishUnstarted(): void {
    this.finished = true;
    this.resolveDone(this.buildResult());
  }

  private finish(): void {
    if (this.finished) {
      return;
    }
    this.finished = true;
    this.alive = false;
    for (const timer of [this.timeoutTimer, this.graceTimer, this.closeTimer]) {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
    for (const [name, capture] of [['stdout', this.stdout], ['stderr', this.stderr]] as const) {
      const rest = capture.end();
      if (rest.length > 0) {
        this.deps.onOutput?.(name, rest);
      }
    }
    this.resolveDone(this.buildResult());
  }

  private buildResult(): RunnerResult {
    return {
      exitCode: this.exitCode,
      signal: this.exitSignal,
      timedOut: this.timedOut,
      cancelled: this.cancelled,
      stdoutTruncated: this.stdout.truncated,
      stderrTruncated: this.stderr.truncated,
      durationMs: this.startedAt === 0 ? 0 : this.now() - this.startedAt,
      stdoutBytes: this.stdout.bytes,
      stderrBytes: this.stderr.bytes,
    };
  }
}
