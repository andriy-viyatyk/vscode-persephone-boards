// `JobSession` over a fake spawn: caps and messages, duplicate ids, the grant text, backstop, silent kill-all, dispose, jobs(),
// the flow-control window. No real processes (those are in persephoneJobs.integration.test.ts).
import * as assert from 'assert';
import type * as childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { BridgeFailure, PERSEPHONE_EXECUTE_EVENT } from '../../bridge/protocol';
import { JobSession, type JobSessionDeps } from '../../execute/jobSession';
import { parseJobRequest, type JobRequest } from '../../execute/jobRequest';
import { ProcessRegistry } from '../../execute/processRegistry';
import type { TreeKiller } from '../../execute/processRunner';

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin = new PassThrough();
  paused = 0;
  constructor(readonly pid: number) {
    super();
  }
  kill(): boolean {
    return true;
  }
  end(code: number | null = 0): void {
    this.emit('exit', code, null);
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit('close', code, null));
  }
}

interface Posted {
  event: string;
  data: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

function setup(options: { registry?: ProcessRegistry; allowed?: () => boolean; isFile?: (path: string) => Promise<boolean>; folder?: string | undefined; windowHigh?: number; windowLow?: number; platform?: NodeJS.Platform; spawnThrows?: Error; bytesAsBase64?: boolean } = {}) {
  const children: FakeChild[] = [];
  const spawned: Array<{ file: string; args: readonly string[]; options: Record<string, any> }> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const posted: Posted[] = [];
  const kills: Array<{ pid: number; signal?: string }> = [];
  const messages: string[] = [];
  let nextPid = 7000;
  const spawn = ((file: string, args: readonly string[], spawnOptions: Record<string, any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (options.spawnThrows) {
      throw options.spawnThrows;
    }
    const child = new FakeChild(nextPid++);
    children.push(child);
    spawned.push({ file, args, options: spawnOptions });
    setImmediate(() => child.emit('spawn'));
    return child;
  }) as unknown as typeof childProcess.spawn;
  const killer: TreeKiller = (plan, child) => {
    kills.push({ pid: (child as unknown as FakeChild).pid, signal: plan.kind === 'signal' ? plan.signal : undefined });
    setImmediate(() => (child as unknown as FakeChild).end(null));
  };
  const deps: JobSessionDeps = {
    boardName: 'Test Board',
    registry: options.registry ?? new ProcessRegistry(),
    post: (event, data) => posted.push({ event, data }),
    isAllowed: options.allowed ?? (() => true),
    explainDenial: () => 'needs "execute", which was not granted',
    log: { info: (m) => messages.push(m), warn: (m) => messages.push(m), debug: (m) => messages.push(m) },
    boardFolder: 'folder' in options ? options.folder : '/boards/b',
    boardDataPath: '/data/b',
    platform: options.platform ?? 'linux',
    spawn,
    killer,
    isFile: options.isFile,
    flushMs: 5,
    windowHigh: options.windowHigh,
    windowLow: options.windowLow,
    bytesAsBase64: options.bytesAsBase64,
    baseEnv: { PATH: '/bin', VSCODE_PID: '1' },
  };
  const session = new JobSession(deps);
  const request = (jobId: string, extra: Record<string, unknown> = {}): JobRequest => parseJobRequest({ jobId, command: 'prog', ...extra });
  const events = (kind?: string) => posted.filter((entry) => entry.event === PERSEPHONE_EXECUTE_EVENT && (kind === undefined || entry.data.kind === kind));
  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 300 && !check(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(check(), 'condition not reached');
  };
  return { session, children, spawned, posted, kills, messages, request, events, waitFor };
}

async function failure(promise: Promise<unknown>): Promise<BridgeFailure> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof BridgeFailure, String(error));
    return error;
  }
  return assert.fail('expected a failure');
}

suite('JobSession (fake spawn)', () => {
  test('starts a shell job in the board folder with the job environment; no timeout, nothing else posted', async () => {
    const { session, spawned, request } = setup();
    assert.deepStrictEqual(await session.start(request('j1', { opts: { env: { A: '1' } } })), {});
    assert.strictEqual(spawned[0].file, 'prog');
    assert.deepStrictEqual(spawned[0].args, []);
    assert.strictEqual(spawned[0].options.shell, true);
    assert.strictEqual(spawned[0].options.cwd, '/boards/b');
    assert.deepStrictEqual(spawned[0].options.env, { PATH: '/bin', A: '1', PERSEPHONE_BOARD_DATA: '/data/b' });
  });

  test('a relative cwd resolves against the board folder, an absolute one is kept', async () => {
    const { session, spawned, request } = setup();
    await session.start(request('j1', { opts: { cwd: 'sub/dir' } }));
    await session.start(request('j2', { opts: { cwd: '/abs/place' } }));
    assert.strictEqual(spawned[0].options.cwd.replace(/\\/g, '/').replace(/^[A-Za-z]:/, ''), '/boards/b/sub/dir');
    assert.strictEqual(spawned[1].options.cwd.replace(/\\/g, '/').replace(/^[A-Za-z]:/, ''), '/abs/place');
  });

  test('shell:false on Linux splits the line; shell:string passes the shell', async () => {
    const { session, spawned, request } = setup();
    await session.start(request('j1', { command: 'node -e "x y"', opts: { shell: false } }));
    assert.deepStrictEqual([spawned[0].file, spawned[0].args, spawned[0].options.shell], ['node', ['-e', 'x y'], false]);
    await session.start(request('j2', { command: 'echo hi', opts: { shell: '/bin/bash' } }));
    assert.strictEqual(spawned[1].options.shell, '/bin/bash');
    const bad = await failure(session.start(request('j3', { command: 'a "b', opts: { shell: false } })));
    assert.match(bad.message, /Unmatched double quote/);
  });

  test('shell:false on another platform passes the whole line as the executable', async () => {
    const { session, spawned, request } = setup({ platform: 'win32' });
    await session.start(request('j1', { command: 'node -e x', opts: { shell: false } }));
    assert.deepStrictEqual([spawned[0].file, spawned[0].args], ['node -e x', []]);
  });

  test('node jobs run the script with the host node, shell ignored; jobs() lists the absolute script path', async () => {
    const { session, spawned, request } = setup({ isFile: async () => true });
    await session.start(request('n1', { node: true, command: 'scripts/a.js', args: ['x'], opts: { shell: true, name: 'worker' } }));
    assert.strictEqual(spawned[0].file, process.execPath);
    assert.ok(spawned[0].args[0].replace(/\\/g, '/').endsWith('/boards/b/scripts/a.js'));
    assert.deepStrictEqual(spawned[0].args.slice(1), ['x']);
    assert.strictEqual(spawned[0].options.shell, false);
    assert.strictEqual(spawned[0].options.env.ELECTRON_RUN_AS_NODE, '1');
    assert.strictEqual(spawned[0].options.env.NODE_NO_WARNINGS, '1');
    const [job] = session.list();
    assert.strictEqual(job.jobId, 'n1');
    assert.strictEqual(job.name, 'worker');
    assert.strictEqual(job.command, spawned[0].args[0]);
  });

  test('a missing node script is the documented text and spawns nothing', async () => {
    const { session, spawned, request } = setup({ isFile: async () => false });
    const failed = await failure(session.start(request('n1', { node: true, command: 'nope.js' })));
    assert.match(failed.message, /^Node script not found: .*nope\.js$/);
    assert.strictEqual(spawned.length, 0);
    assert.deepStrictEqual(session.list(), []);
  });

  test('without the grant: Persephone text, no process, the precise reason only in the log', async () => {
    const { session, spawned, request, messages } = setup({ allowed: () => false });
    const failed = await failure(session.start(request('j1')));
    assert.strictEqual(failed.code, 'permission-denied');
    assert.strictEqual(failed.boardCode, undefined);
    assert.strictEqual(failed.message, 'permission-denied: "execute" is not enabled in board-manifest.json');
    assert.strictEqual(spawned.length, 0);
    assert.ok(messages.some((message) => message.includes('needs "execute", which was not granted')));
  });

  test('a board folder that is not on the local disk', async () => {
    const { session, request } = setup({ folder: undefined });
    assert.strictEqual((await failure(session.start(request('j1')))).message, 'Processes need a board folder on the local disk.');
  });

  test('duplicate id; per-panel and total caps with their messages; ids are freed on exit', async () => {
    const { session, children, request, waitFor } = setup();
    await session.start(request('dup'));
    assert.match((await failure(session.start(request('dup')))).message, /already running/);
    for (let i = 0; i < 7; i++) {
      await session.start(request(`p${i}`));
    }
    assert.strictEqual((await failure(session.start(request('over')))).message, 'Too many running processes (8) in this board (VS Code limit).');
    children[0].end(0);
    await waitFor(() => session.list().length === 7);
    await session.start(request('dup'));

    const small = setup({ registry: new ProcessRegistry(1) });
    await small.session.start(small.request('a'));
    assert.strictEqual((await failure(small.session.start(small.request('b')))).message, 'Too many running processes in VS Code (VS Code limit).');
  });

  test('a spawn failure is the raw OS text and frees the id', async () => {
    const failing = setup({ spawnThrows: new Error('spawn prog ENOENT') });
    assert.strictEqual((await failure(failing.session.start(failing.request('j1')))).message, 'spawn prog ENOENT');
    assert.deepStrictEqual(failing.session.list(), []);
    assert.strictEqual(failing.events().length, 0, 'a job that never started reports nothing');
  });

  test('output is posted as raw bytes in order, then exit; the exit code and signal are reported; a node job reports no signal', async () => {
    const { session, children, request, events, waitFor } = setup({ isFile: async () => true });
    await session.start(request('j1'));
    children[0].stdout.write(Buffer.from([1, 2, 3]));
    children[0].stderr.write('err');
    await waitFor(() => events().length >= 2);
    assert.deepStrictEqual(Array.from(events('stdout')[0].data.chunk as Uint8Array), [1, 2, 3]);
    assert.strictEqual(Buffer.from(events('stderr')[0].data.chunk).toString(), 'err');
    children[0].end(5);
    await waitFor(() => events('exit').length === 1);
    assert.deepStrictEqual({ code: events('exit')[0].data.code, signal: events('exit')[0].data.signal }, { code: 5, signal: null });

    await session.start(request('n1', { node: true, command: 'x.js' }));
    children[1].emit('exit', null, 'SIGTERM');
    children[1].stdout.end();
    children[1].stderr.end();
    setImmediate(() => children[1].emit('close', null, 'SIGTERM'));
    await waitFor(() => events('exit').length === 2);
    assert.deepStrictEqual({ code: events('exit')[1].data.code, signal: events('exit')[1].data.signal }, { code: null, signal: null });
  });

  test('chunks can be encoded as base64 text', async () => {
    const { session, children, request, events, waitFor } = setup({ bytesAsBase64: true });
    await session.start(request('j1'));
    children[0].stdout.write(Buffer.from([0, 255, 128]));
    await waitFor(() => events('stdout').length === 1);
    assert.strictEqual(events('stdout')[0].data.chunk, Buffer.from([0, 255, 128]).toString('base64'));
  });

  test('the grant backstop: a flush after the grant is gone kills the job and posts nothing', async () => {
    let allowed = true;
    const { session, children, request, events, kills, waitFor } = setup({ allowed: () => allowed });
    await session.start(request('j1'));
    allowed = false;
    children[0].stdout.write('secret');
    await waitFor(() => kills.length > 0);
    assert.strictEqual(events('stdout').length, 0);
  });

  test('stdin and endStdin need the grant; kill and ack and jobs do not', async () => {
    let allowed = true;
    const { session, children, request, kills, waitFor } = setup({ allowed: () => allowed });
    await session.start(request('j1'));
    const written: string[] = [];
    children[0].stdin.on('data', (chunk: Buffer) => written.push(chunk.toString()));
    session.stdin('j1', 'a');
    await waitFor(() => written.length === 1);
    allowed = false;
    session.stdin('j1', 'b');
    session.endStdin('j1');
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepStrictEqual(written, ['a']);
    assert.strictEqual(children[0].stdin.writableEnded, false);
    assert.strictEqual(session.list().length, 1);
    session.kill('j1', 'SIGINT');
    await waitFor(() => kills.length === 1);
    assert.strictEqual(kills[0].signal, 'SIGINT');
  });

  test('kill with an unknown signal is ignored (SIGTERM, logged); unknown ids and kill after exit are no-ops', async () => {
    const { session, children, request, kills, messages, waitFor } = setup();
    await session.start(request('j1'));
    session.kill('j1', 'SIGNOPE');
    await waitFor(() => kills.length === 1);
    assert.strictEqual(kills[0].signal, 'SIGTERM');
    assert.ok(messages.some((message) => message.includes('unknown signal ignored')));
    await waitFor(() => session.list().length === 0);
    session.kill('j1');
    session.kill('nope');
    session.stdin('nope', 'x');
    session.endStdin('nope');
    session.ack('nope', 5);
    assert.strictEqual(kills.length, 1);
    void children;
  });

  test('killAll(silent) kills every job, posts no exit, and frees the ids at once', async () => {
    const { session, request, events, kills, waitFor } = setup();
    await session.start(request('a'));
    await session.start(request('b'));
    session.killAll('page reload', { silent: true });
    assert.deepStrictEqual(session.list(), []);
    await session.start(request('a')); // reuse
    await waitFor(() => kills.length >= 2);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.strictEqual(events('exit').length, 0);
  });

  test('dispose kills and refuses new work', async () => {
    const { session, request, kills, waitFor } = setup();
    await session.start(request('a'));
    session.dispose();
    await waitFor(() => kills.length === 1);
    assert.match((await failure(session.start(request('b')))).message, /closing/);
  });

  test('a registry kill (deactivation) reaches the job', async () => {
    const registry = new ProcessRegistry();
    const { session, request, kills, waitFor } = setup({ registry });
    await session.start(request('a'));
    registry.killAll({ sync: false });
    await waitFor(() => kills.length === 1);
    void session;
  });

  test('flow control: the child is paused above the window and resumes when the page acknowledges', async () => {
    const { session, children, request, events, waitFor } = setup({ windowHigh: 10, windowLow: 4 });
    await session.start(request('j1'));
    const pauses: string[] = [];
    children[0].stdout.on('pause', () => pauses.push('pause'));
    children[0].stdout.on('resume', () => pauses.push('resume'));
    children[0].stdout.write(Buffer.alloc(12, 1));
    await waitFor(() => events('stdout').length === 1);
    await waitFor(() => pauses.includes('pause'));
    // written while paused: held back, not delivered
    children[0].stdout.write(Buffer.alloc(5, 2));
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.strictEqual(events('stdout').length, 1);
    session.ack('j1', 12);
    await waitFor(() => events('stdout').length === 2);
    assert.ok(pauses.includes('resume'));
    assert.strictEqual(events('stdout')[1].data.chunk.length, 5);
  });

  test('detachAll keeps the jobs, silently: list() and kill() work, no output or exit reaches the page', async () => {
    const registry = new ProcessRegistry();
    const { session, children, request, events, kills, waitFor, messages } = setup({ registry });
    await session.start(request('a', { opts: { name: 'keeper' } }));
    session.detachAll('page reload');
    assert.deepStrictEqual(session.list(), [{ jobId: 'a', command: 'prog', name: 'keeper' }]);
    assert.strictEqual(registry.count, 1);
    assert.ok(messages.some((message) => message.includes('keeping 1 job(s) (page reload, board busy)')));
    children[0].stdout.write(Buffer.from('after detach'));
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.strictEqual(events().length, 0, 'output after the detach is dropped');
    session.kill('a');
    await waitFor(() => kills.length === 1);
    await waitFor(() => session.list().length === 0);
    assert.strictEqual(events('exit').length, 0, 'the exit of a detached job is not reported');
    assert.strictEqual(registry.count, 0);
  });

  test('a detached job that exits frees its id, its registry slot and the caps, and posts nothing', async () => {
    const registry = new ProcessRegistry(8);
    const { session, children, request, events, waitFor, posted } = setup({ registry });
    for (let i = 0; i < 8; i++) {
      await session.start(request(`j${i}`));
    }
    session.detachAll('page reload');
    assert.match((await failure(session.start(request('over')))).message, /Too many running processes \(8\)/);
    children[0].end(0);
    await waitFor(() => session.list().length === 7);
    assert.strictEqual(registry.count, 7);
    await session.start(request('j0')); // the id and the slot are free again
    assert.strictEqual(session.list().length, 8);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.strictEqual(events('exit').length, 0);
    assert.strictEqual(posted.length, 0);
  });

  test('detachAll releases a paused stream so the child cannot block on acknowledgements that never come', async () => {
    const { session, children, request, events, waitFor } = setup({ windowHigh: 10, windowLow: 4 });
    await session.start(request('j1'));
    const pauses: string[] = [];
    children[0].stdout.on('pause', () => pauses.push('pause'));
    children[0].stdout.on('resume', () => pauses.push('resume'));
    children[0].stdout.write(Buffer.alloc(12, 1));
    await waitFor(() => events('stdout').length === 1);
    await waitFor(() => pauses.includes('pause'));
    session.detachAll('page reload');
    await waitFor(() => pauses.includes('resume'));
    session.ack('j1', 12); // a late ack of the old page changes nothing
    children[0].stdout.write(Buffer.alloc(50, 2));
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.strictEqual(pauses.filter((entry) => entry === 'pause').length, 1, 'never paused again');
    assert.strictEqual(events('stdout').length, 1);
  });

  test('detachAll after several reloads: jobs of every earlier lifetime stay listed and killable', async () => {
    const { session, request, kills, waitFor } = setup();
    await session.start(request('old', { opts: { name: 'first' } }));
    session.detachAll('page reload');
    await session.start(request('mid', { opts: { name: 'second' } }));
    session.detachAll('page reload');
    await session.start(request('new'));
    session.detachAll('page reload');
    assert.deepStrictEqual(session.list().map((job) => job.jobId), ['old', 'mid', 'new']);
    session.kill('old');
    session.kill('mid');
    await waitFor(() => kills.length === 2);
    await waitFor(() => session.list().length === 1);
    session.killAll('page reload', { silent: true }); // a later page that is not busy kills the rest
    assert.deepStrictEqual(session.list(), []);
    await waitFor(() => kills.length === 3);
  });

  test('detachAll with no job is a no-op, and dispose still kills detached jobs', async () => {
    const { session, request, kills, waitFor } = setup();
    session.detachAll('page reload');
    await session.start(request('a'));
    session.detachAll('page reload');
    session.dispose();
    await waitFor(() => kills.length === 1);
    assert.deepStrictEqual(session.list(), []);
  });

  test('a detached job loses its grant: the next output kills it, silently', async () => {
    let allowed = true;
    const { session, children, request, events, kills, waitFor } = setup({ allowed: () => allowed });
    await session.start(request('a'));
    session.detachAll('page reload');
    allowed = false;
    children[0].stdout.write(Buffer.from('x'));
    await waitFor(() => kills.length === 1);
    assert.strictEqual(events().length, 0);
  });
});
