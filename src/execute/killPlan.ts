// How to kill a process tree on each platform. Pure: no `vscode` import; the platform is a parameter.
import * as nodePath from 'node:path';

export type KillPhase = 'term' | 'kill';

export type KillPlan =
  | { kind: 'taskkill'; file: string; args: string[] }
  | { kind: 'signal'; target: number; signal: 'SIGTERM' | 'SIGKILL' };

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
export function planKill(pid: number, platform: NodeJS.Platform, systemRoot: string | undefined, phase: KillPhase): KillPlan | undefined {
  if (!Number.isInteger(pid) || pid <= 1) {
    return undefined;
  }
  if (platform === 'win32') {
    return { kind: 'taskkill', file: taskkillPath(systemRoot), args: ['/pid', String(pid), '/T', '/F'] };
  }
  return { kind: 'signal', target: -pid, signal: phase === 'term' ? 'SIGTERM' : 'SIGKILL' };
}
