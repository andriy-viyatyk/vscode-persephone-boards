// One job: read the live window entries of the registry folder. The bridge only reads; it never deletes.
import * as fs from 'fs';
import * as path from 'path';
import { isProcessAlive } from '../processAlive';
import { parseWindowEntry } from '../windowEntry';
import type { LiveWindow } from './windowSelection';

export function readRegistry(dir: string, log: (message: string) => void, isAlive: (pid: number) => boolean = isProcessAlive): LiveWindow[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const windows: LiveWindow[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) {
      continue;
    }
    const file = path.join(dir, name);
    try {
      const entry = parseWindowEntry(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (!entry) {
        log(`ignoring malformed registry file ${name}`);
        continue;
      }
      if (isAlive(entry.pid)) {
        windows.push({ ...entry, mtimeMs: fs.statSync(file).mtimeMs });
      }
    } catch {
      log(`ignoring unreadable registry file ${name}`);
    }
  }
  return windows;
}
