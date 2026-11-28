// One job: the isolated VS Code process: arguments, profile, environment, spawn, readiness, stop, crash state.
// No `vscode` import; everything it touches is injected (`LauncherDeps`), so it is unit-tested with fakes.
// Public shape (`TestInstanceLauncher`, `LauncherDeps`, `LaunchOptions`, `LauncherSnapshot`, `TEST_TOKEN_ENV`,
// `connection()`) is the contract the forwarded-call and screen tasks build on.
import * as path from 'path';
import { browserWebSocketUrl, findWorkbenchPage, listTargets, parseDevToolsActivePort, type FetchFn } from './cdpTargets';
import { ProfileLock, readLogTail, removeStalePortFile, seedSettings, type ProfileFs } from './testInstanceProfile';

/** The per-launch secret: set in the child's environment, kept in launcher memory, never shown to an agent. */
export const TEST_TOKEN_ENV = 'PERSEPHONE_BOARDS_TEST_TOKEN';

export const READY_TIMEOUT_MS = 60_000;
export const READY_POLL_MS = 250;
export const STOP_WAIT_MS = 15_000;
const DOM_READY_EXPRESSION = "!!document.querySelector('.monaco-workbench')";

export type LauncherState = 'stopped' | 'starting' | 'running' | 'stopping' | 'exited' | 'crashed';

export interface LaunchOptions {
  folder: string;
}

export interface ChildLike {
  pid?: number;
  onExit(callback: (code: number | null, signal: string | null) => void): void;
  onError(callback: (error: Error) => void): void;
  unref(): void;
}

/** What the readiness probe needs from a CDP connection (the real `CdpClient` fits). */
export interface CdpConnection {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  close(): void;
}

export type LauncherFs = ProfileFs & { statSync(path: string): { isDirectory(): boolean } };

export interface LauncherDeps {
  execPath: string;
  extensionPath: string;
  /** The `test-instance/` folder: `user/`, `ext/` and `instance.lock` live in it; it is never deleted. */
  profileRoot: string;
  spawn(command: string, args: string[], options: { env: Record<string, string> }): ChildLike;
  fs: LauncherFs;
  fetch: FetchFn;
  connectCdp(url: string): Promise<CdpConnection>;
  /** Readiness condition 4: the extension in the child answers the forwarded-call hook (any failure = false). */
  probeHook(connection: { inspectPort: number; token: string }): Promise<boolean>;
  pickFreePort(): Promise<number>;
  randomToken(): string;
  now(): number;
  sleep(ms: number): Promise<void>;
  isAlive(pid: number): boolean;
  killTree(pid: number): Promise<void>;
  killTreeSync(pid: number): void;
  ownEnv: Record<string, string | undefined>;
  log(message: string): void;
  readyTimeoutMs?: number;
}

export interface LauncherSnapshot {
  state: LauncherState;
  pid?: number;
  workspace?: string;
  cdpPort?: number;
  inspectPort?: number;
  startedAt?: string;
  uptimeSeconds?: number;
  exitCode?: number | null;
  signal?: string | null;
  endedAt?: string;
  lastError?: string;
  profile: string;
  note: string;
}

export interface LauncherConnection {
  cdpPort: number;
  inspectPort: number;
  browserWsUrl: string;
  token: string;
}

export interface StopResult {
  wasRunning: boolean;
  pid?: number;
}

export interface ArgsInput {
  userDataDir: string;
  extensionsDir: string;
  inspectPort: number;
  extensionPath: string;
  folder: string;
}

/** The exact argument list; the workspace folder is last and `--remote-debugging-port=0` is the only CDP port flag. */
export function buildArgs(input: ArgsInput): string[] {
  return [
    `--user-data-dir=${input.userDataDir}`,
    `--extensions-dir=${input.extensionsDir}`,
    '--remote-debugging-port=0',
    `--inspect-extensions=${input.inspectPort}`,
    `--extensionDevelopmentPath=${input.extensionPath}`,
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-workspace-trust',
    '--disable-telemetry',
    '--disable-updates',
    '--new-window',
    input.folder,
  ];
}

/**
 * The child's environment: a copy of ours without every `VSCODE_*` key (`VSCODE_IPC_HOOK` would make the new
 * process hand its launch to the user's running window) and without `ELECTRON_RUN_AS_NODE`, plus the token.
 */
export function buildEnv(ownEnv: Record<string, string | undefined>, token: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(ownEnv)) {
    if (value === undefined || /^VSCODE_/i.test(key) || /^ELECTRON_RUN_AS_NODE$/i.test(key)) {
      continue;
    }
    env[key] = value;
  }
  env[TEST_TOKEN_ENV] = token;
  return env;
}

interface Launch {
  child: ChildLike;
  pid: number;
  token: string;
  workspace: string;
  userDataDir: string;
  inspectPort: number;
  cdpPort?: number;
  browserWsUrl?: string;
  startedAtMs: number;
  stopRequested: boolean;
  exited?: { code: number | null; signal: string | null };
}

export class TestInstanceLauncher {
  private state: LauncherState = 'stopped';
  private launch: Launch | undefined;
  private lastError: string | undefined;
  private seedNote: string | undefined;
  private ended: { code: number | null; signal: string | null; at: number } | undefined;
  private lastFacts: { pid: number; workspace: string; cdpPort?: number; inspectPort: number; startedAtMs: number } | undefined;
  private orphanPid: number | undefined;
  private stopPromise: Promise<StopResult> | undefined;
  private readonly lock: ProfileLock;
  private readonly userDataDir: string;
  private readonly extensionsDir: string;

  constructor(private readonly deps: LauncherDeps) {
    this.userDataDir = path.join(deps.profileRoot, 'user');
    this.extensionsDir = path.join(deps.profileRoot, 'ext');
    this.lock = new ProfileLock(path.join(deps.profileRoot, 'instance.lock'), deps.fs, deps.isAlive);
    this.refreshOrphan();
  }

  /** A pure in-memory read (the `status` getter rule): no I/O, no token. */
  snapshot(): LauncherSnapshot {
    const out: LauncherSnapshot = { state: this.state, profile: this.deps.profileRoot, note: this.note() };
    const facts = this.launch ?? this.lastFacts;
    if (facts) {
      out.pid = facts.pid;
      out.workspace = facts.workspace;
      if (facts.cdpPort !== undefined) {
        out.cdpPort = facts.cdpPort;
      }
      out.inspectPort = facts.inspectPort;
      out.startedAt = new Date(facts.startedAtMs).toISOString();
      if (this.state === 'running') {
        out.uptimeSeconds = Math.max(0, Math.floor((this.deps.now() - facts.startedAtMs) / 1000));
      }
    }
    if (this.ended && (this.state === 'exited' || this.state === 'crashed')) {
      out.exitCode = this.ended.code;
      if (this.ended.signal) {
        out.signal = this.ended.signal;
      }
      out.endedAt = new Date(this.ended.at).toISOString();
    }
    if (this.lastError !== undefined) {
      out.lastError = this.lastError;
    }
    return out;
  }

  /** For in-process callers only (forwarded calls, screenshots). Contains the token: never return it to an agent. */
  connection(): LauncherConnection | undefined {
    const launch = this.launch;
    if (this.state !== 'running' || !launch || launch.cdpPort === undefined || launch.browserWsUrl === undefined) {
      return undefined;
    }
    return { cdpPort: launch.cdpPort, inspectPort: launch.inspectPort, browserWsUrl: launch.browserWsUrl, token: launch.token };
  }

  async start(options: LaunchOptions): Promise<LauncherSnapshot> {
    const { deps } = this;
    if (this.state === 'starting' || this.state === 'running' || this.state === 'stopping') {
      const pid = this.launch?.pid;
      throw new Error(`A test instance is already ${this.state}${pid ? ` (pid ${pid})` : ''} in this window: stop it first with testInstance.stop().`);
    }
    if (deps.ownEnv[TEST_TOKEN_ENV]) {
      throw new Error('This window is itself a test instance; a test instance does not launch test instances.');
    }
    if (!deps.fs.existsSync(deps.execPath)) {
      throw new Error(`The VS Code executable was not found: ${deps.execPath}`);
    }
    const built = path.join(deps.extensionPath, 'dist', 'extension.js');
    if (!deps.fs.existsSync(built)) {
      throw new Error(`The extension is not built (${built} is missing): run npm run compile.`);
    }
    let isDirectory = false;
    try {
      isDirectory = deps.fs.statSync(options.folder).isDirectory();
    } catch {
      // reported below
    }
    if (!isDirectory) {
      throw new Error(`"${options.folder}" is not an existing directory.`);
    }
    this.state = 'starting';
    this.lastError = undefined;
    this.ended = undefined;
    this.lastFacts = undefined;
    this.seedNote = undefined;
    let launch: Launch | undefined;
    let lockHeld = false;
    try {
      deps.fs.mkdirSync(this.userDataDir, { recursive: true });
      deps.fs.mkdirSync(this.extensionsDir, { recursive: true });
      this.seedNote = seedSettings(this.userDataDir, deps.fs).note;
      const acquired = this.lock.acquire();
      if (!acquired.ok) {
        // Nothing of ours to release: leave the other window's lock alone.
        this.state = 'stopped';
        this.lastError = acquired.message;
        throw new Error(acquired.message);
      }
      lockHeld = true;
      removeStalePortFile(this.userDataDir, deps.fs);
      const inspectPort = await deps.pickFreePort();
      const token = deps.randomToken();
      const args = buildArgs({
        userDataDir: this.userDataDir,
        extensionsDir: this.extensionsDir,
        inspectPort,
        extensionPath: deps.extensionPath,
        folder: options.folder,
      });
      const child = deps.spawn(deps.execPath, args, { env: buildEnv(deps.ownEnv, token) });
      if (child.pid === undefined) {
        throw new Error('The test instance could not be started (no process id).');
      }
      launch = {
        child,
        pid: child.pid,
        token,
        workspace: options.folder,
        userDataDir: this.userDataDir,
        inspectPort,
        startedAtMs: deps.now(),
        stopRequested: false,
      };
      this.launch = launch;
      this.lock.setPid(launch.pid);
      const current = launch;
      child.onExit((code, signal) => this.handleExit(current, code, signal));
      child.onError((error) => {
        deps.log(`test instance process error: ${error.message}`);
        this.handleExit(current, null, null);
      });
      child.unref();
      deps.log(`test instance started (pid ${launch.pid}) on ${options.folder}; waiting for it to be ready`);
      await this.waitUntilReady(launch);
      if (launch.stopRequested) {
        throw new Error('The test instance was stopped before it was ready.');
      }
      this.state = 'running';
      this.orphanPid = undefined;
      deps.log(`test instance ready (pid ${launch.pid}, CDP port ${launch.cdpPort}, inspector port ${launch.inspectPort})`);
      return this.snapshot();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.lastError = this.lastError ?? message;
      if (launch && this.launch === launch && !launch.stopRequested && !launch.exited) {
        await this.teardown(launch);
      }
      if (!launch && lockHeld) {
        this.lock.release();
      }
      if (this.state === 'starting') {
        this.state = 'stopped';
        this.launch = undefined;
      }
      this.refreshOrphan();
      throw error instanceof Error ? error : new Error(message);
    }
  }

  /** Idempotent: "not running" is a result, not an error. Only ever kills the pid this launcher spawned. */
  stop(): Promise<StopResult> {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    const launch = this.launch;
    if (!launch || (this.state !== 'starting' && this.state !== 'running')) {
      return Promise.resolve({ wasRunning: false });
    }
    launch.stopRequested = true;
    this.state = 'stopping';
    this.stopPromise = (async () => {
      try {
        await this.teardown(launch);
      } finally {
        this.state = 'stopped';
        this.launch = undefined;
        this.lastFacts = undefined;
        this.lastError = undefined;
        this.stopPromise = undefined;
        this.refreshOrphan();
      }
      this.deps.log(`test instance stopped (pid ${launch.pid})`);
      return { wasRunning: true, pid: launch.pid };
    })();
    return this.stopPromise;
  }

  /** Synchronous kill for deactivation (VS Code does not wait). Releases the lock. */
  dispose(): void {
    const launch = this.launch;
    if (launch) {
      launch.stopRequested = true;
      if (!launch.exited) {
        this.deps.killTreeSync(launch.pid);
      }
      this.lock.release();
    }
    this.launch = undefined;
    this.state = 'stopped';
  }

  private async teardown(launch: Launch): Promise<void> {
    launch.stopRequested = true;
    if (!launch.exited) {
      await this.deps.killTree(launch.pid);
    }
    const deadline = this.deps.now() + STOP_WAIT_MS;
    while (!launch.exited && this.deps.isAlive(launch.pid) && this.deps.now() < deadline) {
      await this.deps.sleep(100);
    }
    this.lock.release();
    if (this.launch === launch) {
      this.launch = undefined;
    }
  }

  private handleExit(launch: Launch, code: number | null, signal: string | null): void {
    launch.exited = { code, signal };
    if (this.launch !== launch || launch.stopRequested || this.state !== 'running') {
      return; // a stop, or the start loop (it sees `exited` and reports)
    }
    this.finishUnrequested(launch);
  }

  private finishUnrequested(launch: Launch): void {
    const exited = launch.exited ?? { code: null, signal: null };
    this.lastFacts = { pid: launch.pid, workspace: launch.workspace, cdpPort: launch.cdpPort, inspectPort: launch.inspectPort, startedAtMs: launch.startedAtMs };
    this.ended = { code: exited.code, signal: exited.signal, at: this.deps.now() };
    this.state = exited.code === 0 && !exited.signal ? 'exited' : 'crashed';
    this.launch = undefined; // the token is forgotten
    this.lock.release();
    this.deps.log(`test instance ended unexpectedly (pid ${launch.pid}, exit code ${String(exited.code)}, signal ${String(exited.signal)})`);
  }

  private async waitUntilReady(launch: Launch): Promise<void> {
    const { deps } = this;
    const timeoutMs = deps.readyTimeoutMs ?? READY_TIMEOUT_MS;
    const deadline = deps.now() + timeoutMs;
    for (;;) {
      if (launch.stopRequested) {
        return;
      }
      if (launch.exited) {
        const exitCode = launch.exited.code;
        this.finishUnrequested(launch);
        const tail = readLogTail(launch.userDataDir, deps.fs, 15);
        this.lastError = `exited before it was ready (exit code ${String(exitCode)})`;
        throw new Error(`The test instance exited before it was ready (exit code ${String(exitCode)}).${tail ? `\nLast lines of main.log:\n${tail}` : ''}`);
      }
      const missing = await this.missingPieces(launch);
      if (missing.length === 0) {
        return;
      }
      if (deps.now() >= deadline) {
        throw new Error(`The test instance was not ready after ${Math.round(timeoutMs / 1000)} s; missing: ${missing.join(', ')}.`);
      }
      await deps.sleep(READY_POLL_MS);
    }
  }

  /** The readiness conditions that do not hold yet (empty = ready). A failed poll means "not up yet". */
  private async missingPieces(launch: Launch): Promise<string[]> {
    const { deps } = this;
    if (launch.cdpPort === undefined) {
      try {
        const parsed = parseDevToolsActivePort(String(deps.fs.readFileSync(path.join(launch.userDataDir, 'DevToolsActivePort'), 'utf8')));
        if (parsed) {
          launch.cdpPort = parsed.port;
          launch.browserWsUrl = browserWebSocketUrl(parsed.port, parsed.browserPath);
        }
      } catch {
        // not written yet
      }
    }
    if (launch.cdpPort === undefined) {
      return ['DevToolsActivePort file (CDP port)', 'workbench DOM', 'extension host inspector', 'extension hook'];
    }
    const missing: string[] = [];
    let domReady = false;
    try {
      const page = findWorkbenchPage(await listTargets(launch.cdpPort, deps.fetch));
      if (page) {
        const url = page.webSocketDebuggerUrl ?? `ws://127.0.0.1:${launch.cdpPort}/devtools/page/${page.id}`;
        const connection = await deps.connectCdp(url);
        try {
          const result = (await connection.send('Runtime.evaluate', { expression: DOM_READY_EXPRESSION, returnByValue: true })) as
            | { result?: { value?: unknown } }
            | undefined;
          domReady = result?.result?.value === true;
        } finally {
          connection.close();
        }
      }
    } catch {
      // not up yet
    }
    if (!domReady) {
      missing.push(`workbench DOM on port ${launch.cdpPort}`);
    }
    let inspectorReady = false;
    try {
      inspectorReady = (await listTargets(launch.inspectPort, deps.fetch)).some((target) => target.type === 'node');
    } catch {
      // not up yet
    }
    if (!inspectorReady) {
      missing.push(`extension host inspector on port ${launch.inspectPort}`);
    }
    let hookReady = false;
    if (inspectorReady) {
      try {
        hookReady = await deps.probeHook({ inspectPort: launch.inspectPort, token: launch.token });
      } catch {
        // not up yet
      }
    }
    if (!hookReady) {
      missing.push(`extension hook on inspector port ${launch.inspectPort}`);
    }
    return missing;
  }

  private refreshOrphan(): void {
    const orphan = this.launch ? undefined : this.lock.orphan();
    this.orphanPid = orphan && orphan.ownerPid !== process.pid ? orphan.pid : undefined;
  }

  private note(): string {
    const extra = this.seedNote ? ` ${this.seedNote}` : '';
    switch (this.state) {
      case 'stopped':
        return this.orphanPid !== undefined
          ? `not running here, but a test instance from an earlier session may still run (pid ${this.orphanPid}); close it by hand. testInstance.start() launches an isolated VS Code window.${extra}`
          : `not running: testInstance.start() launches an isolated VS Code window.${extra}`;
      case 'starting':
        return `starting: wait a moment, then read testInstance.status again.${extra}`;
      case 'running':
        return `running: stop it with testInstance.stop().${extra}`;
      case 'stopping':
        return 'stopping: the test window is being closed.';
      case 'exited':
        return 'the test window was closed (exit code 0). testInstance.start() launches a new one.';
      case 'crashed':
        return 'the test instance ended unexpectedly. testInstance.start() launches a new one.';
    }
  }
}
