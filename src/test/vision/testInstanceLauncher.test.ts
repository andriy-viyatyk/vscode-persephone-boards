import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { FetchFn } from '../../vision/cdpTargets';
import {
  buildArgs,
  buildEnv,
  TEST_TOKEN_ENV,
  TestInstanceLauncher,
  type ChildLike,
  type LauncherDeps,
} from '../../vision/testInstanceLauncher';

class FakeChild implements ChildLike {
  exitCallback: (code: number | null, signal: string | null) => void = () => undefined;
  unrefCalls = 0;
  constructor(readonly pid: number | undefined) {}
  onExit(callback: (code: number | null, signal: string | null) => void): void {
    this.exitCallback = callback;
  }
  onError(): void {}
  unref(): void {
    this.unrefCalls++;
  }
}

const CDP_PORT = 9222;
const INSPECT_PORT = 9300;

class World {
  now = 1_000_000;
  portFile: string | undefined;
  pageTarget = false;
  dom = false;
  inspector = false;
  /** Whether the extension in the fake child answers the forwarded-call hook. */
  hook = true;
  probes: Array<{ inspectPort: number; token: string }> = [];
  alive = new Set<number>();
  spawned: Array<{ command: string; args: string[]; env: Record<string, string>; child: FakeChild }> = [];
  killed: number[] = [];
  killedSync: number[] = [];
  logs: string[] = [];
  nextPid = 4242;
  sleeps = 0;
  /** Runs on each sleep: the test moves the fake world along. */
  onSleep: (count: number) => void = () => undefined;
  /** Runs at the spawn. */
  onSpawn: (child: FakeChild) => void = () => undefined;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-launcher-'));
  readonly profileRoot = path.join(this.root, 'test-instance');
  readonly extensionPath = path.join(this.root, 'ext');
  readonly execPath = path.join(this.root, 'Code.exe');
  readonly folder = path.join(this.root, 'ws');
  ownEnv: Record<string, string | undefined> = { PATH: '/bin', VSCODE_IPC_HOOK: 'hook', VSCODE_PID: '1', ELECTRON_RUN_AS_NODE: '1', HOME: '/h' };
  tokens = 0;
  spawnPid: number | undefined | 'next' = 'next';

  constructor() {
    fs.mkdirSync(path.join(this.extensionPath, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(this.extensionPath, 'dist', 'extension.js'), '');
    fs.writeFileSync(this.execPath, '');
    fs.mkdirSync(this.folder, { recursive: true });
  }

  cleanup(): void {
    fs.rmSync(this.root, { recursive: true, force: true });
  }

  makeReady(): void {
    this.portFile = `${CDP_PORT}\n/devtools/browser/abc`;
    this.pageTarget = true;
    this.dom = true;
    this.inspector = true;
  }

  deps(overrides: Partial<LauncherDeps> = {}): LauncherDeps {
    const fetchFn: FetchFn = async (url) => {
      const port = Number(/:(\d+)\//.exec(url)?.[1]);
      let body: unknown[] = [];
      if (port === CDP_PORT && this.pageTarget) {
        body = [{ id: 'P1', type: 'page', url: 'vscode-file://app/workbench.html', title: 'w', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/P1' }];
      } else if (port === INSPECT_PORT && this.inspector) {
        body = [{ id: 'N1', type: 'node', url: '', title: 'exthost' }];
      } else if (port !== CDP_PORT && port !== INSPECT_PORT) {
        throw new Error('connection refused');
      } else if (port === CDP_PORT && !this.pageTarget) {
        throw new Error('connection refused');
      }
      return { ok: true, status: 200, json: async () => body };
    };
    return {
      execPath: this.execPath,
      extensionPath: this.extensionPath,
      profileRoot: this.profileRoot,
      spawn: (command, args, options) => {
        const pid = this.spawnPid === 'next' ? this.nextPid++ : this.spawnPid;
        const child = new FakeChild(pid);
        if (pid !== undefined) {
          this.alive.add(pid);
        }
        this.spawned.push({ command, args, env: options.env, child });
        this.onSpawn(child);
        return child;
      },
      fs,
      fetch: fetchFn,
      connectCdp: async () => ({
        send: async () => ({ result: { value: this.dom } }),
        close: () => undefined,
      }),
      probeHook: async (connection) => {
        this.probes.push(connection);
        return this.hook;
      },
      pickFreePort: async () => INSPECT_PORT,
      randomToken: () => `token-${++this.tokens}`,
      now: () => this.now,
      sleep: async (ms) => {
        this.now += ms;
        this.sleeps++;
        this.onSleep(this.sleeps);
      },
      isAlive: (pid) => this.alive.has(pid),
      killTree: async (pid) => {
        this.killed.push(pid);
        this.alive.delete(pid);
        this.spawned.find((entry) => entry.child.pid === pid)?.child.exitCallback(null, 'SIGKILL');
      },
      killTreeSync: (pid) => {
        this.killedSync.push(pid);
        this.alive.delete(pid);
      },
      ownEnv: this.ownEnv,
      log: (message) => this.logs.push(message),
      ...overrides,
    };
  }

  /** Writes the port file at the moment of the spawn, as Chromium does shortly after. */
  portFileOnSpawn(): void {
    this.onSpawn = () => {
      fs.mkdirSync(path.join(this.profileRoot, 'user'), { recursive: true });
      fs.writeFileSync(path.join(this.profileRoot, 'user', 'DevToolsActivePort'), `${CDP_PORT}\n/devtools/browser/abc`);
    };
  }
}

suite('testInstanceLauncher', () => {
  let world: World;
  setup(() => {
    world = new World();
  });
  teardown(() => world.cleanup());

  test('buildArgs: exact list and order, workspace last, only --remote-debugging-port=0', () => {
    const args = buildArgs({ userDataDir: '/p/user', extensionsDir: '/p/ext', inspectPort: 9300, extensionPath: '/x', folder: '/w' });
    assert.deepStrictEqual(args, [
      '--user-data-dir=/p/user',
      '--extensions-dir=/p/ext',
      '--remote-debugging-port=0',
      '--inspect-extensions=9300',
      '--extensionDevelopmentPath=/x',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-workspace-trust',
      '--disable-telemetry',
      '--disable-updates',
      '--new-window',
      '/w',
    ]);
    assert.deepStrictEqual(args.filter((arg) => arg.startsWith('--remote-debugging-port')), ['--remote-debugging-port=0']);
  });

  test('buildEnv strips every VSCODE_* key and ELECTRON_RUN_AS_NODE, keeps PATH, adds the token', () => {
    const env = buildEnv({ PATH: '/bin', VSCODE_IPC_HOOK: 'h', VSCODE_CWD: 'c', vscode_nls_config: 'n', ELECTRON_RUN_AS_NODE: '1', HOME: '/h', EMPTY: undefined }, 'tok');
    assert.deepStrictEqual(env, { PATH: '/bin', HOME: '/h', [TEST_TOKEN_ENV]: 'tok' });
  });

  test('start spawns with the scrubbed env, a per-launch token that is not in snapshot() or the log, and becomes running only when everything is ready', async () => {
    world.portFileOnSpawn();
    world.pageTarget = true;
    world.dom = true;
    world.inspector = true;
    const launcher = new TestInstanceLauncher(world.deps());
    const snapshot = await launcher.start({ folder: world.folder });
    assert.strictEqual(snapshot.state, 'running');
    assert.strictEqual(snapshot.pid, 4242);
    assert.strictEqual(snapshot.cdpPort, CDP_PORT);
    assert.strictEqual(snapshot.inspectPort, INSPECT_PORT);
    assert.strictEqual(snapshot.workspace, world.folder);
    const [launch] = world.spawned;
    assert.strictEqual(launch.command, world.execPath);
    assert.strictEqual(launch.args.at(-1), world.folder);
    assert.strictEqual(launch.env[TEST_TOKEN_ENV], 'token-1');
    assert.ok(!Object.keys(launch.env).some((key) => /^VSCODE_/.test(key) || key === 'ELECTRON_RUN_AS_NODE'));
    assert.strictEqual(launch.env.PATH, '/bin');
    assert.strictEqual(launch.child.unrefCalls, 1);
    assert.ok(!JSON.stringify(snapshot).includes('token-1'));
    assert.ok(!world.logs.join('\n').includes('token-1'));
    assert.strictEqual(launcher.connection()?.token, 'token-1');
    assert.strictEqual(launcher.connection()?.browserWsUrl, `ws://127.0.0.1:${CDP_PORT}/devtools/browser/abc`);
    await launcher.stop();
    assert.strictEqual(launcher.connection(), undefined);
    // a second launch gets a different token
    await launcher.start({ folder: world.folder });
    assert.strictEqual(world.spawned[1].env[TEST_TOKEN_ENV], 'token-2');
    await launcher.stop();
  });

  test('a stale DevToolsActivePort file is deleted before the spawn', async () => {
    fs.mkdirSync(path.join(world.profileRoot, 'user'), { recursive: true });
    fs.writeFileSync(path.join(world.profileRoot, 'user', 'DevToolsActivePort'), '1111\n/devtools/browser/stale');
    let presentAtSpawn: boolean | undefined;
    world.onSpawn = () => {
      presentAtSpawn = fs.existsSync(path.join(world.profileRoot, 'user', 'DevToolsActivePort'));
      world.makeReady();
      fs.writeFileSync(path.join(world.profileRoot, 'user', 'DevToolsActivePort'), world.portFile!);
    };
    const launcher = new TestInstanceLauncher(world.deps());
    const snapshot = await launcher.start({ folder: world.folder });
    assert.strictEqual(presentAtSpawn, false);
    assert.strictEqual(snapshot.cdpPort, CDP_PORT);
    await launcher.stop();
  });

  test('readiness needs all three conditions; each missing one keeps the state starting', async () => {
    world.portFileOnSpawn();
    world.pageTarget = true;
    world.dom = false; // page target exists but the workbench DOM has not rendered
    world.inspector = false;
    const launcher = new TestInstanceLauncher(world.deps());
    const states: string[] = [];
    world.onSleep = (count) => {
      states.push(launcher.snapshot().state);
      if (count === 2) {
        world.dom = true;
      }
      if (count === 4) {
        world.inspector = true;
      }
    };
    const snapshot = await launcher.start({ folder: world.folder });
    assert.strictEqual(snapshot.state, 'running');
    assert.ok(world.sleeps >= 4, `slept ${world.sleeps} times`);
    assert.ok(states.every((state) => state === 'starting'), states.join(','));
    await launcher.stop();
  });

  test('readiness needs the fourth condition: the extension hook answers (the probe gets the connection; the token is not logged)', async () => {
    world.portFileOnSpawn();
    world.pageTarget = true;
    world.dom = true;
    world.inspector = true;
    world.hook = false;
    const launcher = new TestInstanceLauncher(world.deps());
    const states: string[] = [];
    world.onSleep = (count) => {
      states.push(launcher.snapshot().state);
      if (count === 3) {
        world.hook = true;
      }
    };
    const snapshot = await launcher.start({ folder: world.folder });
    assert.strictEqual(snapshot.state, 'running');
    assert.ok(world.sleeps >= 3, `slept ${world.sleeps} times`);
    assert.ok(states.every((state) => state === 'starting'), states.join(','));
    assert.ok(world.probes.length >= 4);
    assert.deepStrictEqual(world.probes[0], { inspectPort: INSPECT_PORT, token: 'token-1' });
    assert.ok(!world.logs.join('\n').includes('token-1'));
    await launcher.stop();
  });

  test('a timeout names the missing extension hook', async () => {
    world.portFileOnSpawn();
    world.pageTarget = true;
    world.dom = true;
    world.inspector = true;
    world.hook = false;
    const launcher = new TestInstanceLauncher(world.deps({ readyTimeoutMs: 1000 }));
    await assert.rejects(
      launcher.start({ folder: world.folder }),
      (error: Error) => error.message.includes(`extension hook on inspector port ${INSPECT_PORT}`) && !error.message.includes('token-1'),
    );
    assert.strictEqual(launcher.snapshot().state, 'stopped');
  });

  test('a timeout kills the tree, reports the missing pieces and ends stopped', async () => {
    world.portFileOnSpawn();
    world.pageTarget = true;
    world.dom = false;
    world.inspector = false;
    const launcher = new TestInstanceLauncher(world.deps({ readyTimeoutMs: 2000 }));
    await assert.rejects(
      launcher.start({ folder: world.folder }),
      (error: Error) => error.message.includes('not ready after 2 s') && error.message.includes(`workbench DOM on port ${CDP_PORT}`) && error.message.includes(`extension host inspector on port ${INSPECT_PORT}`),
    );
    assert.deepStrictEqual(world.killed, [4242]);
    assert.strictEqual(launcher.snapshot().state, 'stopped');
    assert.ok(launcher.snapshot().lastError?.includes('not ready'));
    assert.ok(!fs.existsSync(path.join(world.profileRoot, 'instance.lock')));
  });

  test('an exit before ready rejects with the exit code and the main.log tail, and marks crashed', async () => {
    const logDir = path.join(world.profileRoot, 'user', 'logs', '20240101T000000');
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(path.join(logDir, 'main.log'), 'line one\nline two');
    world.onSleep = () => {
      world.spawned[0].child.exitCallback(9, null);
    };
    const launcher = new TestInstanceLauncher(world.deps());
    await assert.rejects(launcher.start({ folder: world.folder }), (error: Error) => error.message.includes('exit code 9') && error.message.includes('line two'));
    assert.strictEqual(launcher.snapshot().state, 'crashed');
    assert.strictEqual(launcher.snapshot().exitCode, 9);
    assert.deepStrictEqual(world.killed, []);
    assert.ok(!fs.existsSync(path.join(world.profileRoot, 'instance.lock')));
  });

  test('a second start while running rejects', async () => {
    world.portFileOnSpawn();
    world.makeReady();
    const launcher = new TestInstanceLauncher(world.deps());
    await launcher.start({ folder: world.folder });
    await assert.rejects(launcher.start({ folder: world.folder }), /already running \(pid 4242\)/);
    await launcher.stop();
  });

  test('stop kills only the recorded pid, is idempotent, clears the token and the lock', async () => {
    world.portFileOnSpawn();
    world.makeReady();
    world.alive.add(7777); // some other process: must never be touched
    const launcher = new TestInstanceLauncher(world.deps());
    assert.deepStrictEqual(await launcher.stop(), { wasRunning: false });
    await launcher.start({ folder: world.folder });
    assert.ok(fs.existsSync(path.join(world.profileRoot, 'instance.lock')));
    assert.deepStrictEqual(await launcher.stop(), { wasRunning: true, pid: 4242 });
    assert.deepStrictEqual(world.killed, [4242]);
    assert.ok(world.alive.has(7777));
    assert.strictEqual(launcher.connection(), undefined);
    assert.strictEqual(launcher.snapshot().state, 'stopped');
    assert.ok(!fs.existsSync(path.join(world.profileRoot, 'instance.lock')));
    assert.deepStrictEqual(await launcher.stop(), { wasRunning: false });
    assert.deepStrictEqual(world.killed, [4242]);
  });

  test('an unrequested exit shows crashed (non-zero) or exited (zero) with the exit code', async () => {
    world.portFileOnSpawn();
    world.makeReady();
    const launcher = new TestInstanceLauncher(world.deps());
    await launcher.start({ folder: world.folder });
    world.spawned[0].child.exitCallback(3, null);
    let snapshot = launcher.snapshot();
    assert.strictEqual(snapshot.state, 'crashed');
    assert.strictEqual(snapshot.exitCode, 3);
    assert.ok(snapshot.endedAt);
    assert.strictEqual(launcher.connection(), undefined);
    assert.ok(!fs.existsSync(path.join(world.profileRoot, 'instance.lock')));
    await launcher.start({ folder: world.folder });
    world.spawned[1].child.exitCallback(0, null);
    snapshot = launcher.snapshot();
    assert.strictEqual(snapshot.state, 'exited');
    assert.strictEqual(snapshot.exitCode, 0);
  });

  test('dispose calls the synchronous kill and releases the lock', async () => {
    world.portFileOnSpawn();
    world.makeReady();
    const launcher = new TestInstanceLauncher(world.deps());
    await launcher.start({ folder: world.folder });
    launcher.dispose();
    assert.deepStrictEqual(world.killedSync, [4242]);
    assert.ok(!fs.existsSync(path.join(world.profileRoot, 'instance.lock')));
    assert.strictEqual(launcher.snapshot().state, 'stopped');
    launcher.dispose(); // twice is fine
    assert.deepStrictEqual(world.killedSync, [4242]);
  });

  test('a nested test instance (token env set) refuses', async () => {
    world.ownEnv[TEST_TOKEN_ENV] = 'outer';
    const launcher = new TestInstanceLauncher(world.deps());
    await assert.rejects(launcher.start({ folder: world.folder }), /does not launch test instances/);
    assert.strictEqual(world.spawned.length, 0);
  });

  test('a missing executable, a missing dist/extension.js and a bad folder refuse before anything spawns', async () => {
    const launcher = new TestInstanceLauncher(world.deps());
    await assert.rejects(launcher.start({ folder: path.join(world.root, 'nope') }), /not an existing directory/);
    await assert.rejects(launcher.start({ folder: path.join(world.root, 'Code.exe') }), /not an existing directory/);
    fs.rmSync(path.join(world.extensionPath, 'dist', 'extension.js'));
    await assert.rejects(launcher.start({ folder: world.folder }), /npm run compile/);
    fs.rmSync(world.execPath);
    await assert.rejects(launcher.start({ folder: world.folder }), /executable was not found/);
    assert.strictEqual(world.spawned.length, 0);
    assert.strictEqual(launcher.snapshot().state, 'stopped');
  });

  test('a live lock from another window refuses and leaves that lock alone', async () => {
    fs.mkdirSync(world.profileRoot, { recursive: true });
    fs.writeFileSync(path.join(world.profileRoot, 'instance.lock'), JSON.stringify({ pid: 5151, ownerPid: 1, startedAt: 'x' }));
    world.alive.add(5151);
    const launcher = new TestInstanceLauncher(world.deps());
    assert.ok(launcher.snapshot().note.includes('pid 5151'));
    await assert.rejects(launcher.start({ folder: world.folder }), /already running for this profile \(pid 5151/);
    assert.ok(fs.existsSync(path.join(world.profileRoot, 'instance.lock')));
    assert.strictEqual(world.spawned.length, 0);
    assert.deepStrictEqual(world.killed, []);
  });

  test('a spawn without a pid is reported and releases the lock', async () => {
    world.spawnPid = undefined;
    const launcher = new TestInstanceLauncher(world.deps());
    await assert.rejects(launcher.start({ folder: world.folder }), /no process id/);
    assert.strictEqual(launcher.snapshot().state, 'stopped');
    assert.ok(!fs.existsSync(path.join(world.profileRoot, 'instance.lock')));
  });
});
