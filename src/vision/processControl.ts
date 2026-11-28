// One job: liveness and tree-kill of a process this extension spawned. No `vscode` import.
// Only ever called with a pid the launcher recorded from its own spawn.
import { spawn, spawnSync } from 'child_process';

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Synchronous kill of the whole tree (deactivation does not wait). */
export function killTreeSync(pid: number, platform: NodeJS.Platform = process.platform): void {
  if (platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

/** Graceful-then-forced kill of the whole tree: taskkill on Windows; SIGTERM, then SIGKILL after `graceMs` on POSIX. */
export async function killTree(pid: number, platform: NodeJS.Platform = process.platform, graceMs = 5000): Promise<void> {
  if (platform === 'win32') {
    await new Promise<void>((resolve) => {
      const child = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      child.once('exit', () => resolve());
      child.once('error', () => resolve());
    });
    return;
  }
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      return;
    }
  }
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline && isProcessAlive(pid)) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (isProcessAlive(pid)) {
    killTreeSync(pid, platform);
  }
}
