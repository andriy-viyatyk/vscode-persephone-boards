// The interactive mode of `ProcessRunner` (`persephone.execute` jobs, US-042) over a fake spawn: no timer, open stdin, raw chunks,
// raw spawn errors, the stream grace re-armed per chunk and held while paused. The non-interactive behaviour stays covered by
// processRunner.test.ts (real processes).
import * as assert from 'assert';
import type * as childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { ProcessRunner, type SpawnSpec, type TreeKiller } from '../../execute/processRunner';

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin = new PassThrough();
  readonly written: Buffer[] = [];
  constructor(readonly pid: number) {
    super();
    this.stdin.on('data', (chunk: Buffer) => this.written.push(chunk));
  }
  kill(): boolean {
    return true;
  }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function setup(extra: Partial<SpawnSpec> = {}, options: { failSpawn?: Error; graceMs?: number; spawnError?: Error } = {}) {
  const child = new FakeChild(4242);
  const spawned: Array<{ file: string; args: readonly string[]; options: Record<string, unknown> }> = [];
  const spawn = ((file: string, args: readonly string[], spawnOptions: Record<string, unknown>) => {
    spawned.push({ file, args, options: spawnOptions });
    if (options.failSpawn) {
      throw options.failSpawn;
    }
    setImmediate(() => (options.spawnError ? child.emit('error', options.spawnError) : child.emit('spawn')));
    return child;
  }) as unknown as typeof childProcess.spawn;
  const chunks: Array<[string, string]> = [];
  const kills: Array<{ signal?: string; target?: number; kind: string }> = [];
  const killer: TreeKiller = (plan) => kills.push(plan.kind === 'signal' ? { kind: 'signal', target: plan.target, signal: plan.signal } : { kind: 'taskkill' });
  const spec: SpawnSpec = { file: 'prog', args: [], shell: true, cwd: '/w', env: {}, timeoutMs: 1, bare: false, interactive: true, ...extra };
  const runner = new ProcessRunner(spec, {
    spawn,
    platform: 'linux',
    killer,
    onChunk: (stream, chunk) => chunks.push([stream, chunk.toString()]),
    streamCloseGraceMs: options.graceMs ?? 30,
  });
  return { runner, child, spawned, chunks, kills };
}

suite('process runner: interactive mode (fake spawn)', () => {
  test('no timeout timer: a timeoutMs of 1 ms does not end the run', async () => {
    const { runner } = setup();
    await runner.start();
    await wait(50);
    assert.strictEqual(runner.signalTree(), true, 'still alive');
  });

  test('a shell string is passed to spawn; raw bytes are delivered uncapped and undecoded', async () => {
    const { runner, child, spawned, chunks } = setup({ shell: 'bash' });
    await runner.start();
    assert.strictEqual(spawned[0].options.shell, 'bash');
    const big = Buffer.alloc(9 * 1024 * 1024, 0x61);
    child.stdout.write(big);
    child.stdout.write(Buffer.from([0xff, 0xfe]));
    await wait(30);
    const total = chunks.reduce((sum, [, text]) => sum + Buffer.byteLength(text, 'latin1'), 0);
    assert.ok(total > 9 * 1024 * 1024, 'nothing was dropped');
  });

  test('stdin stays open until endStdin; write takes text and bytes', async () => {
    const { runner, child } = setup();
    await runner.start();
    runner.write('he');
    runner.write(new Uint8Array([0x6c, 0x6c, 0x6f]));
    await wait(10);
    assert.strictEqual(Buffer.concat(child.written).toString(), 'hello');
    assert.strictEqual(child.stdin.writableEnded, false);
    runner.endStdin();
    assert.strictEqual(child.stdin.writableEnded, true);
    runner.write('late'); // after the end: ignored, no throw
    runner.endStdin();
  });

  test('a spawn failure keeps the raw OS message (sync throw and async error)', async () => {
    const sync = setup({}, { failSpawn: new Error('spawn nope ENOENT') });
    await assert.rejects(sync.runner.start(), (error: Error) => error.message === 'spawn nope ENOENT' && error.constructor === Error);
    const later = setup({}, { spawnError: new Error('spawn EINVAL') });
    await assert.rejects(later.runner.start(), /^Error: spawn EINVAL$/);
  });

  test('the Windows script pre-check is skipped', async () => {
    const child = new FakeChild(1);
    let called = false;
    const spawn = (() => {
      called = true;
      setImmediate(() => child.emit('spawn'));
      return child;
    }) as unknown as typeof childProcess.spawn;
    const runner = new ProcessRunner(
      { file: 'a.cmd', args: [], shell: false, cwd: '/', env: {}, timeoutMs: 0, bare: false, interactive: true },
      { spawn, platform: 'win32', onChunk: () => undefined },
    );
    await runner.start();
    assert.ok(called);
  });

  test('signalTree sends exactly one custom signal to the group, without escalation', async () => {
    const { runner, kills } = setup();
    await runner.start();
    runner.signalTree('SIGINT');
    await wait(60);
    assert.deepStrictEqual(kills, [{ kind: 'signal', target: -4242, signal: 'SIGINT' }]);
  });

  test('the grace after exit is re-armed per chunk', async () => {
    const { runner, child } = setup({}, { graceMs: 60 });
    await runner.start();
    child.emit('exit', 0, null);
    let done = false;
    void runner.done.then(() => (done = true));
    for (let i = 0; i < 4; i++) {
      await wait(30);
      child.stdout.write('x');
    }
    assert.strictEqual(done, false, 'chunks kept the streams alive');
    await wait(150);
    assert.strictEqual(done, true);
  });

  test('the grace does not run while the streams are paused, and starts again on resume', async () => {
    const { runner, child } = setup({}, { graceMs: 30 });
    await runner.start();
    runner.pauseStreams();
    child.emit('exit', 0, null);
    let done = false;
    void runner.done.then(() => (done = true));
    await wait(120);
    assert.strictEqual(done, false, 'paused: nothing is destroyed');
    runner.resumeStreams();
    await wait(120);
    assert.strictEqual(done, true);
  });

  test('close ends the run at once', async () => {
    const { runner, child } = setup();
    await runner.start();
    child.emit('exit', 3, null);
    child.emit('close', 3, null);
    const result = await runner.done;
    assert.strictEqual(result.exitCode, 3);
    assert.strictEqual(result.timedOut, false);
  });
});
