// One job: the test instance's profile on disk: seeded settings, the one-instance-per-profile lock file,
// the stale `DevToolsActivePort` cleanup and the main-log tail. The profile is never deleted. No `vscode` import.
import type * as nodeFs from 'fs';
import * as path from 'path';

export type ProfileFs = Pick<typeof nodeFs, 'existsSync' | 'mkdirSync' | 'readFileSync' | 'writeFileSync' | 'rmSync' | 'readdirSync'>;

/** Added only when the key is missing (the user may change them in the test window). */
export const SEEDED_SETTINGS: Readonly<Record<string, unknown>> = {
  'workbench.startupEditor': 'none',
  'telemetry.telemetryLevel': 'off',
  'update.mode': 'none',
  'extensions.autoUpdate': false,
  'window.restoreWindows': 'none',
  'workbench.tips.enabled': false,
  'workbench.secondarySideBar.defaultVisibility': 'hidden',
  'chat.disableAIFeatures': true,
  'git.openRepositoryInParentFolders': 'never',
  // Modal dialogs render in the workbench DOM so screenshots and clicks reach them.
  'window.dialogStyle': 'custom',
};

/** Always written (the user's own trust decision is mirrored by `start` refusing an untrusted window). */
export const FORCED_SETTINGS: Readonly<Record<string, unknown>> = {
  'security.workspace.trust.enabled': false,
};

export interface SeedResult {
  /** Set when the settings file was left alone. */
  note?: string;
}

export function seedSettings(userDataDir: string, fs: ProfileFs): SeedResult {
  const file = path.join(userDataDir, 'User', 'settings.json');
  let current: Record<string, unknown> = {};
  if (fs.existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(String(fs.readFileSync(file, 'utf8')));
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('not an object');
      }
      current = parsed as Record<string, unknown>;
    } catch {
      return { note: `The test profile's settings.json is not plain JSON (${file}); it was left as it is.` };
    }
  }
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(SEEDED_SETTINGS)) {
    if (!(key in next)) {
      next[key] = value;
    }
  }
  Object.assign(next, FORCED_SETTINGS);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
  return {};
}

/** Chromium does not remove the file when its process is killed; a stale one would be read as a live port. */
export function removeStalePortFile(userDataDir: string, fs: ProfileFs): void {
  fs.rmSync(path.join(userDataDir, 'DevToolsActivePort'), { force: true });
}

export interface LockRecord {
  /** The test instance's pid; 0 while it is being started. */
  pid: number;
  /** The extension host that owns the launch. */
  ownerPid: number;
  startedAt: string;
}

export type AcquireResult = { ok: true } | { ok: false; message: string };

export class ProfileLock {
  constructor(
    private readonly file: string,
    private readonly fs: ProfileFs,
    private readonly isAlive: (pid: number) => boolean,
    private readonly ownPid: number = process.pid,
    private readonly now: () => number = Date.now,
  ) {}

  read(): LockRecord | undefined {
    try {
      const parsed = JSON.parse(String(this.fs.readFileSync(this.file, 'utf8'))) as Partial<LockRecord>;
      if (typeof parsed.pid === 'number' && typeof parsed.ownerPid === 'number') {
        return { pid: parsed.pid, ownerPid: parsed.ownerPid, startedAt: String(parsed.startedAt ?? '') };
      }
    } catch {
      // missing or unreadable: no lock
    }
    return undefined;
  }

  /** A live pid in the file is a conflict; a stale file is taken over. */
  acquire(): AcquireResult {
    const existing = this.read();
    if (existing) {
      if (existing.pid > 0 && this.isAlive(existing.pid)) {
        return { ok: false, message: this.conflict(`pid ${existing.pid}, started by another window`) };
      }
      if (existing.pid === 0 && existing.ownerPid !== this.ownPid && this.isAlive(existing.ownerPid)) {
        return { ok: false, message: this.conflict('being started by another window') };
      }
    }
    this.write({ pid: 0, ownerPid: this.ownPid, startedAt: new Date(this.now()).toISOString() });
    return { ok: true };
  }

  /** Records the child's pid after the spawn. */
  setPid(pid: number): void {
    this.write({ pid, ownerPid: this.ownPid, startedAt: new Date(this.now()).toISOString() });
  }

  release(): void {
    const existing = this.read();
    if (existing && existing.ownerPid !== this.ownPid) {
      return; // not ours (another window took over a stale file)
    }
    this.fs.rmSync(this.file, { force: true });
  }

  /** A live test instance recorded by an earlier session of this or another window (never killed by us). */
  orphan(): LockRecord | undefined {
    const existing = this.read();
    return existing && existing.pid > 0 && this.isAlive(existing.pid) ? existing : undefined;
  }

  private write(record: LockRecord): void {
    this.fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.fs.writeFileSync(this.file, JSON.stringify(record));
  }

  private conflict(who: string): string {
    return `A test instance is already running for this profile (${who}). Stop it from that window or close it.`;
  }
}

/** The last `lines` lines of the newest `logs/<session>/main.log` in the user-data dir (for a failed launch). */
export function readLogTail(userDataDir: string, fs: ProfileFs, lines = 15): string {
  try {
    const logsDir = path.join(userDataDir, 'logs');
    const sessions = (fs.readdirSync(logsDir) as string[]).sort();
    for (const session of sessions.reverse()) {
      const file = path.join(logsDir, session, 'main.log');
      if (fs.existsSync(file)) {
        return String(fs.readFileSync(file, 'utf8')).split(/\r?\n/).filter((line) => line !== '').slice(-lines).join('\n');
      }
    }
  } catch {
    // no log yet
  }
  return '';
}
