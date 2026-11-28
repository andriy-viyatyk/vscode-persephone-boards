// How to kill a process tree on each platform. Pure: no `vscode` import; the platform is a parameter.
import * as nodeOs from 'node:os';
import * as nodePath from 'node:path';

/** `custom`: one board-requested signal (`persephone.execute` `kill(signal)`), never escalated. */
export type KillPhase = 'term' | 'kill' | 'custom';

export type KillPlan =
  | { kind: 'taskkill'; file: string; args: string[] }
  | { kind: 'signal'; target: number; signal: NodeJS.Signals };

/** The Windows system folder from the environment (never a PATH lookup for `taskkill`). */
export function systemRootOf(env: { SystemRoot?: string; windir?: string }): string | undefined {
  return env.SystemRoot || env.windir || undefined;
}

export function taskkillPath(systemRoot: string | undefined): string {
  return nodePath.win32.join(systemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
}

/**
 * Windows: `taskkill /pid N /T /F` by absolute path (kills the whole tree at once). POSIX: the process group the
 * `detached` spawn created (negative pid), SIGTERM first and SIGKILL after the grace period. A pid that is not a
 * real process id (<= 1) is refused (`undefined`): never `kill(-0)` or `kill(-1)`.
 */
export function planKill(
  pid: number,
  platform: NodeJS.Platform,
  systemRoot: string | undefined,
  phase: KillPhase,
  customSignal?: NodeJS.Signals,
): KillPlan | undefined {
  if (!Number.isInteger(pid) || pid <= 1) {
    return undefined;
  }
  if (platform === 'win32') {
    return { kind: 'taskkill', file: taskkillPath(systemRoot), args: ['/pid', String(pid), '/T', '/F'] };
  }
  return { kind: 'signal', target: -pid, signal: phase === 'custom' ? (customSignal ?? 'SIGTERM') : phase === 'term' ? 'SIGTERM' : 'SIGKILL' };
}

/** A signal name the OS knows (a key of `os.constants.signals`), else `undefined`: an unknown name is ignored by the caller. */
export function validSignal(name: unknown): NodeJS.Signals | undefined {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(nodeOs.constants.signals, name) ? (name as NodeJS.Signals) : undefined;
}
