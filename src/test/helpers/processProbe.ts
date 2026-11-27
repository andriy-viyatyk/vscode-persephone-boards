// Helpers for tests that start real processes.
import * as path from 'node:path';

export const EXEC_FIXTURE = path.resolve(__dirname, '../../../test-fixtures/boards/exec');
export const SCRIPTS = path.join(EXEC_FIXTURE, 'scripts');

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === 'EPERM';
  }
}

export async function waitUntil(check: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}
