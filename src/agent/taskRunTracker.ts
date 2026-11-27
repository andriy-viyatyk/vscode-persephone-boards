// One job: decide when one task run has ended from the global task events. The `TaskExecution` is only known after
// `executeTask` resolves, but a quick task can end before that, so events are buffered until `attach`. Pure:
// no `vscode` import (executions are opaque values compared with `same`).
import { REAL_TIMERS, type Timers } from './waitFor';

export interface TaskEndInfo {
  /** `undefined` when the process was terminated or the task had no process. */
  exitCode: number | undefined;
  hadProcess: boolean;
}

export type TaskEventKind = 'processStart' | 'processEnd' | 'end';

interface BufferedEvent<E> {
  kind: TaskEventKind;
  execution: E;
  exitCode?: number;
}

/** After the process ended, wait this long for the task end event (so "running" is already false when we answer). */
export const END_GRACE_MS = 500;

export class TaskRunTracker<E> {
  readonly ended: Promise<TaskEndInfo>;
  private resolveEnded!: (info: TaskEndInfo) => void;
  private execution: E | undefined;
  private attached = false;
  private buffer: BufferedEvent<E>[] = [];
  private hadProcess = false;
  private processEnd: { exitCode: number | undefined } | undefined;
  private graceHandle: unknown;
  private done = false;

  constructor(
    private readonly same: (a: E, b: E) => boolean,
    private readonly timers: Timers = REAL_TIMERS,
    private readonly graceMs = END_GRACE_MS,
  ) {
    this.ended = new Promise((resolve) => {
      this.resolveEnded = resolve;
    });
  }

  event(kind: TaskEventKind, execution: E, exitCode?: number): void {
    if (this.done) {
      return;
    }
    if (!this.attached) {
      this.buffer.push({ kind, execution, exitCode });
      return;
    }
    if (!this.same(this.execution as E, execution)) {
      return;
    }
    this.apply(kind, exitCode);
  }

  /** The execution `executeTask` returned: replays the events that arrived before it. */
  attach(execution: E): void {
    this.execution = execution;
    this.attached = true;
    const pending = this.buffer;
    this.buffer = [];
    for (const item of pending) {
      if (this.same(execution, item.execution)) {
        this.apply(item.kind, item.exitCode);
      }
    }
  }

  private apply(kind: TaskEventKind, exitCode: number | undefined): void {
    if (this.done) {
      return;
    }
    if (kind === 'processStart') {
      this.hadProcess = true;
    } else if (kind === 'processEnd') {
      this.hadProcess = true;
      this.processEnd = { exitCode };
      this.graceHandle ??= this.timers.setTimeout(() => this.finish(), this.graceMs);
    } else {
      this.finish();
    }
  }

  private finish(): void {
    if (this.done) {
      return;
    }
    this.done = true;
    this.timers.clearTimeout(this.graceHandle);
    this.resolveEnded({ exitCode: this.processEnd?.exitCode, hadProcess: this.hadProcess });
  }
}
