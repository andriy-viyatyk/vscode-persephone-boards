// One job: write, remove and clean the registry file of this window (`<dir>/<pid>.json`). Atomic write (temp file, rename).
// No `vscode` import: the folder is a parameter so tests use a temp directory.
import * as fs from 'fs';
import * as path from 'path';
import { isProcessAlive } from './processAlive';
import { parseWindowEntry, type WindowEntry } from './windowEntry';

export function entryFilePath(dir: string, pid: number): string {
  return path.join(dir, `${pid}.json`);
}

/** Writes the entry for its own pid; creates the folder (user-only where the platform honours the mode). */
export function writeWindowEntry(dir: string, entry: WindowEntry): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = entryFilePath(dir, entry.pid);
  const temp = `${target}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(entry), { mode: 0o600 });
  fs.renameSync(temp, target);
}

export function removeWindowEntry(dir: string, pid: number): void {
  try {
    fs.unlinkSync(entryFilePath(dir, pid));
  } catch {
    // already gone
  }
}

/** Deletes entries whose process is dead (and unreadable ones); returns the removed file names. */
export function cleanStaleEntries(dir: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) {
      continue;
    }
    const file = path.join(dir, name);
    let stale: boolean;
    try {
      const entry = parseWindowEntry(JSON.parse(fs.readFileSync(file, 'utf8')));
      stale = entry === undefined || !isProcessAlive(entry.pid);
    } catch {
      stale = true;
    }
    if (stale) {
      try {
        fs.unlinkSync(file);
        removed.push(name);
      } catch {
        // leave it
      }
    }
  }
  return removed;
}
