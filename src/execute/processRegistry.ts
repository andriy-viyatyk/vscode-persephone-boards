// Every live run of every panel: the global cap and the shutdown kill. Pure: no `vscode` import (the structural
// `Disposable` shape matches `vscode.Disposable`).
import { MAX_RUNS_TOTAL } from './executeLimits';

export interface TrackedRun {
  /** Kills the run. `sync: true` (deactivation) must not return before the kill command ran. */
  kill(options: { sync: boolean }): void;
}

export class ProcessRegistry {
  private readonly runs = new Set<TrackedRun>();

  constructor(private readonly maxTotal = MAX_RUNS_TOTAL) {}

  get count(): number {
    return this.runs.size;
  }

  get isFull(): boolean {
    return this.runs.size >= this.maxTotal;
  }

  track(run: TrackedRun): void {
    this.runs.add(run);
  }

  untrack(run: TrackedRun): void {
    this.runs.delete(run);
  }

  killAll(options: { sync: boolean }): void {
    for (const run of [...this.runs]) {
      try {
        run.kill(options);
      } catch {
        // One failing kill must not leave the others running.
      }
    }
  }

  /** Extension deactivation: nothing a board started may outlive the host. */
  dispose(): void {
    this.killAll({ sync: true });
  }
}
