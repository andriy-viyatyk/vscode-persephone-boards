// The session over a fake spawn (no real processes): caps, ids, cancel while starting, kill-all, dispose, backstop.
import * as assert from 'assert';
import type * as childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { BridgeFailure, EXECUTE_EXIT_EVENT, EXECUTE_OUTPUT_EVENT } from '../../bridge/protocol';
import type { RunPaths } from '../../execute/executePaths';
import { ExecuteSession } from '../../execute/executeSession';
import { parseRunRequest } from '../../execute/executeRequest';
import { ProcessRegistry } from '../../execute/processRegistry';
import type { TreeKiller } from '../../execute/processRunner';

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin = new PassThrough();
  constructor(readonly pid: number) {
    super();
  }
  kill(): boolean {
    return true;
  }
  /** The process ends (as a kill would make it). */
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

function setup(options: { registry?: ProcessRegistry; allowed?: () => boolean; resolveDelayMs?: number } = {}) {
  const children: FakeChild[] = [];
  const spawned: { file: string; args: readonly string[] }[] = [];
  const posted: Posted[] = [];
  const kills: number[] = [];
  const messages: string[] = [];
  let nextPid = 4000;
  const spawn = ((file: string, args: readonly string[]) => {
    const child = new FakeChild(nextPid++);
    children.push(child);
    spawned.push({ file, args });
    setImmediate(() => child.emit('spawn'));
    return child;
  }) as unknown as typeof childProcess.spawn;
  const killer: TreeKiller = (_plan, child) => {
    kills.push((child as unknown as FakeChild).pid);
    setImmediate(() => (child as unknown as FakeChild).end(1));
  };
  const session = new ExecuteSession({
    boardName: 'Test Board',
    registry: options.registry ?? new ProcessRegistry(),
    post: (event, data) => posted.push({ event, data }),
    isAllowed: options.allowed ?? (() => true),
    log: { info: (m) => messages.push(m), warn: (m) => messages.push(m) },
    resolve: async () => {
      if (options.resolveDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.resolveDelayMs));
      }
      return { cwd: '/work', cwdBoardPath: '', program: 'prog', bare: true } satisfies RunPaths;
    },
    folders: () => ['ws'],
    platform: 'linux',
    spawn,
    killer,
    flushMs: 5,
  });
  const request = (id: string, extra: Record<string, unknown> = {}) => parseRunRequest({ id, kind: 'program', command: 'prog', ...extra }, { platform: 'linux' });
  const exits = () => posted.filter((entry) => entry.event === EXECUTE_EXIT_EVENT);
  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(check(), 'condition not reached');
  };
  return { session, children, spawned, posted, kills, messages, request, exits, waitFor };
}

async function rejectsWith(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof BridgeFailure && error.code === code, code);
}

suite('execute session', () => {
  test('a run answers with the pid, streams output, then reports the exit after the last chunk', async () => {
    const { session, children, posted, request, exits, waitFor } = setup();
    const started = await session.start(request('r1', { args: ['x'] }));
    assert.strictEqual(started.pid, 4000);
    children[0].stdout.write('hel');
    children[0].stdout.write('lo');
    children[0].stderr.write('oops');
    await waitFor(() => posted.filter((entry) => entry.event === EXECUTE_OUTPUT_EVENT).length >= 2);
    children[0].end(3);
    await waitFor(() => exits().length === 1);
    assert.deepStrictEqual(
      posted.map((entry) => [entry.event, entry.data.stream, entry.data.text]),
      [
        [EXECUTE_OUTPUT_EVENT, 'stdout', 'hello'],
        [EXECUTE_OUTPUT_EVENT, 'stderr', 'oops'],
        [EXECUTE_EXIT_EVENT, undefined, undefined],
      ],
    );
    const result = exits()[0].data.result;
    assert.strictEqual(exits()[0].data.id, 'r1');
    assert.strictEqual(result.exitCode, 3);
    assert.strictEqual(result.cancelled, false);
    assert.strictEqual(typeof result.durationMs, 'number');
  });

  test('per-panel cap of 8, a duplicate live id, and ids are free again after the exit', async () => {
    const { session, children, request, exits, waitFor } = setup();
    for (let i = 1; i <= 8; i++) {
      await session.start(request(`r${i}`));
    }
    await rejectsWith(session.start(request('r9')), 'limit-exceeded');
    await rejectsWith(session.start(request('r1')), 'invalid-params');
    children[0].end(0);
    await waitFor(() => exits().length === 1);
    await session.start(request('r1'));
    session.killAll('test');
  });

  test('the global cap counts runs of all sessions', async () => {
    const registry = new ProcessRegistry(3);
    const a = setup({ registry });
    const b = setup({ registry });
    await a.session.start(a.request('r1'));
    await a.session.start(a.request('r2'));
    await b.session.start(b.request('r1'));
    await rejectsWith(b.session.start(b.request('r2')), 'limit-exceeded');
    assert.strictEqual(registry.count, 3);
    a.session.killAll('test');
    b.session.killAll('test');
    await a.waitFor(() => registry.count === 0);
  });

  test('cancel while the paths are still being resolved: no spawn, an exit event with cancelled', async () => {
    const { session, spawned, request, exits, waitFor } = setup({ resolveDelayMs: 50 });
    const pending = session.start(request('r1'));
    assert.strictEqual(session.cancel('r1'), true);
    assert.deepStrictEqual(await pending, { pid: null });
    assert.strictEqual(spawned.length, 0);
    await waitFor(() => exits().length === 1);
    assert.strictEqual(exits()[0].data.result.cancelled, true);
    assert.strictEqual(exits()[0].data.result.exitCode, null);
  });

  test('cancel: unknown id is false; a live run is killed and reported once; a second cancel after the end is false', async () => {
    const { session, kills, request, exits, waitFor } = setup();
    assert.strictEqual(session.cancel('nope'), false);
    await session.start(request('r1'));
    assert.strictEqual(session.cancel('r1'), true);
    assert.strictEqual(session.cancel('r1'), true);
    await waitFor(() => exits().length === 1);
    assert.strictEqual(exits()[0].data.result.cancelled, true);
    assert.deepStrictEqual(kills, [4000]);
    assert.strictEqual(session.cancel('r1'), false);
  });

  test('a refused resolve (permission-denied) frees the id and the slot', async () => {
    const registry = new ProcessRegistry();
    const failing = new ExecuteSession({
      boardName: 'B',
      registry,
      post: () => undefined,
      isAllowed: () => true,
      log: { info: () => undefined, warn: () => undefined },
      resolve: async () => {
        throw new BridgeFailure('permission-denied', 'outside');
      },
      folders: () => [],
    });
    await rejectsWith(failing.start(parseRunRequest({ id: 'r1', kind: 'program', command: 'x' }, { platform: process.platform })), 'permission-denied');
    assert.strictEqual(registry.count, 0);
  });

  test('killAll kills every run and reports each exit; silent (page reload) reports nothing and frees the ids at once', async () => {
    const loud = setup();
    await loud.session.start(loud.request('r1'));
    await loud.session.start(loud.request('r2'));
    loud.session.killAll('test');
    await loud.waitFor(() => loud.exits().length === 2);
    assert.deepStrictEqual(loud.kills.sort(), [4000, 4001]);

    const quiet = setup();
    await quiet.session.start(quiet.request('r1'));
    quiet.session.killAll('page reload', { silent: true });
    await quiet.session.start(quiet.request('r1')); // the new page reuses the id at once
    await quiet.waitFor(() => quiet.kills.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepStrictEqual(quiet.exits(), []);
    quiet.session.killAll('test');
  });

  test('dispose kills the runs and nothing is posted afterwards', async () => {
    const { session, children, kills, posted, request, waitFor } = setup();
    await session.start(request('r1'));
    session.dispose();
    children[0].stdout.write('late');
    await waitFor(() => kills.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepStrictEqual(posted, []);
    await rejectsWith(session.start(request('r2')), 'io-error');
  });

  test('the grant backstop: when isAllowed turns false the next flush kills the run and posts no output', async () => {
    let allowed = true;
    const { session, children, kills, posted, request, exits, waitFor } = setup({ allowed: () => allowed });
    await session.start(request('r1'));
    children[0].stdout.write('one');
    await waitFor(() => posted.length === 1);
    allowed = false;
    children[0].stdout.write('two');
    await waitFor(() => kills.length === 1);
    await waitFor(() => exits().length === 1);
    assert.deepStrictEqual(posted.filter((entry) => entry.event === EXECUTE_OUTPUT_EVENT).map((entry) => entry.data.text), ['one']);
    assert.strictEqual(exits()[0].data.result.cancelled, true);
  });

  test('a failed spawn rejects start, reports no exit and frees the slot', async () => {
    const registry = new ProcessRegistry();
    const session = new ExecuteSession({
      boardName: 'B',
      registry,
      post: () => assert.fail('nothing to post'),
      isAllowed: () => true,
      log: { info: () => undefined, warn: () => undefined },
      resolve: async () => ({ cwd: '/w', cwdBoardPath: '', program: 'prog', bare: true }),
      folders: () => [],
      platform: 'linux',
      spawn: (() => {
        const child = new FakeChild(5000);
        setImmediate(() => child.emit('error', Object.assign(new Error('spawn prog ENOENT'), { code: 'ENOENT' })));
        return child;
      }) as unknown as typeof childProcess.spawn,
    });
    await rejectsWith(session.start(parseRunRequest({ id: 'r1', kind: 'program', command: 'prog' }, { platform: 'linux' })), 'not-found');
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.strictEqual(registry.count, 0);
  });

  test('info describes the machine and the caps', () => {
    const { session } = setup();
    assert.deepStrictEqual(session.info(), {
      platform: 'linux',
      shell: '/bin/sh',
      hasWorkspace: true,
      multiRoot: false,
      folders: ['ws'],
      defaultTimeoutMs: 300000,
      maxTimeoutMs: 86400000,
      maxOutputBytes: 4194304,
      maxConcurrent: 8,
    });
  });
});
