// Real processes: the extension host's `process.execPath` is the Electron binary, which runs scripts as Node
// when `ELECTRON_RUN_AS_NODE=1` is in the environment (`buildChildEnv` with `kind: 'node'` guarantees it).
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BridgeFailure } from '../../bridge/protocol';
import { buildChildEnv } from '../../execute/childEnv';
import { isAlive, SCRIPTS, waitUntil } from '../helpers/processProbe';
import { ProcessRunner, isWindowsScript, type RunnerResult, type SpawnSpec } from '../../execute/processRunner';

const platform = process.platform;

interface Started {
  runner: ProcessRunner;
  out: { stdout: string; stderr: string };
}

function nodeSpec(script: string, args: string[], extra: Partial<SpawnSpec> = {}): SpawnSpec {
  return {
    file: process.execPath,
    args: [path.join(SCRIPTS, script), ...args],
    shell: false,
    cwd: SCRIPTS,
    env: buildChildEnv(process.env, {}, { kind: 'node', platform }),
    timeoutMs: 20000,
    bare: false,
    ...extra,
  };
}

function create(spec: SpawnSpec, deps: { maxOutputBytes?: number; killGraceMs?: number; streamCloseGraceMs?: number } = {}): Started {
  const out = { stdout: '', stderr: '' };
  const runner = new ProcessRunner(spec, { ...deps, onOutput: (stream, text) => (out[stream] += text) });
  return { runner, out };
}

async function runToEnd(spec: SpawnSpec, deps = {}): Promise<{ result: RunnerResult; out: Started['out'] }> {
  const { runner, out } = create(spec, deps);
  await runner.start();
  return { result: await runner.done, out };
}

suite('process runner (real processes)', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-runner-'));
  const strays: number[] = [];

  suiteTeardown(() => {
    for (const pid of strays) {
      try {
        process.kill(pid);
      } catch {
        // already gone
      }
    }
    fs.rmSync(temp, { recursive: true, force: true });
  });

  test('exit codes 0 and 3, stdout and stderr text', async () => {
    const ok = await runToEnd(nodeSpec('print.js', ['a', 'b c']));
    assert.strictEqual(ok.result.exitCode, 0);
    assert.strictEqual(ok.result.cancelled, false);
    assert.strictEqual(ok.result.timedOut, false);
    assert.strictEqual(ok.out.stderr, 'to-stderr\n');
    const seen = JSON.parse(ok.out.stdout) as { argv: string[]; electron: string | null; internal: string[] };
    assert.deepStrictEqual(seen.argv, ['a', 'b c']);
    assert.ok(seen.electron, 'ran with the host binary as Node');
    assert.deepStrictEqual(seen.internal, ['ELECTRON_RUN_AS_NODE']);
    assert.strictEqual((await runToEnd(nodeSpec('exit.js', ['3']))).result.exitCode, 3);
  });

  test('input is echoed through stdin', async () => {
    const { out, result } = await runToEnd(nodeSpec('stdin-echo.js', [], { input: 'héllo' }));
    assert.strictEqual(out.stdout, 'got:héllo');
    assert.strictEqual(result.exitCode, 0);
  });

  test('stdin EPIPE (the child never reads a 1 MiB input) does not throw', async () => {
    const errors: unknown[] = [];
    const onError = (error: unknown) => errors.push(error);
    process.on('uncaughtException', onError);
    try {
      const { result } = await runToEnd(nodeSpec('epipe.js', [], { input: 'x'.repeat(1024 * 1024) }));
      assert.strictEqual(result.exitCode, 0);
      await new Promise((resolve) => setTimeout(resolve, 200));
    } finally {
      process.off('uncaughtException', onError);
    }
    assert.deepStrictEqual(errors, []);
  });

  test('output cap: the process keeps running and exits 0, the pipe is drained, the rest is dropped', async () => {
    const cap = 4 * 1024 * 1024;
    const { runner, out } = create(nodeSpec('flood.js', [String(5 * 1024 * 1024)]));
    await runner.start();
    const result = await runner.done;
    assert.strictEqual(result.exitCode, 0);
    assert.strictEqual(result.stdoutTruncated, true);
    assert.strictEqual(result.stderrTruncated, false);
    assert.strictEqual(Buffer.byteLength(out.stdout, 'utf8'), cap);
    assert.strictEqual(result.stdoutBytes, 5 * 1024 * 1024);
  });

  test('a multi-byte character split across writes decodes correctly', async () => {
    const { out } = await runToEnd(nodeSpec('utf8-split.js', []));
    assert.strictEqual(out.stdout, '€');
  });

  test('timeout: timedOut, far sooner than the script would end', async () => {
    const started = Date.now();
    const { result } = await runToEnd(nodeSpec('sleep.js', ['30000'], { timeoutMs: 300 }));
    assert.strictEqual(result.timedOut, true);
    assert.strictEqual(result.cancelled, false);
    assert.ok(Date.now() - started < 10000, 'killed well before the 30 s sleep');
  });

  test('cancel: cancelled, idempotent, false after the end', async () => {
    const { runner, out } = create(nodeSpec('sleep.js', ['30000']));
    await runner.start();
    assert.ok(await waitUntil(() => out.stdout.includes('ready'), 10000));
    assert.strictEqual(runner.cancel(), true);
    assert.strictEqual(runner.cancel(), true);
    const result = await runner.done;
    assert.strictEqual(result.cancelled, true);
    assert.strictEqual(result.timedOut, false);
    assert.strictEqual(runner.cancel(), false);
  });

  test('cancel right after start (before the spawn event) still kills', async () => {
    const { runner } = create(nodeSpec('sleep.js', ['30000']));
    const started = runner.start();
    assert.strictEqual(runner.cancel(), true);
    await started;
    const result = await runner.done;
    assert.strictEqual(result.cancelled, true);
  });

  test('tree kill: the grandchild is gone after cancel', async () => {
    const pidFile = path.join(temp, 'grandchild.pid');
    const { runner, out } = create(nodeSpec('grandchild.js', [pidFile]));
    await runner.start();
    assert.ok(await waitUntil(() => out.stdout.includes('ready') && fs.existsSync(pidFile), 10000));
    const grandchild = Number(fs.readFileSync(pidFile, 'utf8'));
    strays.push(grandchild);
    assert.ok(isAlive(grandchild));
    runner.cancel();
    await runner.done;
    assert.ok(await waitUntil(() => !isAlive(grandchild), 5000), 'grandchild still running');
  });

  test('a grandchild that holds the pipes open after the main process exits does not hang the result', async () => {
    const pidFile = path.join(temp, 'holder.pid');
    const started = Date.now();
    const { result } = await runToEnd(nodeSpec('holdpipe.js', [pidFile]), { streamCloseGraceMs: 300 });
    strays.push(Number(fs.readFileSync(pidFile, 'utf8')));
    assert.strictEqual(result.exitCode, 0);
    assert.ok(Date.now() - started < 3500, 'result came before the grandchild released the pipes');
  });

  test('a missing program is mapped to not-found', async () => {
    const { runner } = create(nodeSpec('print.js', [], { file: path.join(temp, 'no-such-program'), args: [] }));
    await assert.rejects(runner.start(), (error: unknown) => error instanceof BridgeFailure && error.code === 'not-found' && !error.message.includes(temp));
    await runner.done;
  });

  test('a .cmd file without a shell is invalid-params, not a thrown EINVAL (win32)', async function () {
    if (platform !== 'win32') {
      this.skip();
    }
    const script = path.join(temp, 'hello.cmd');
    fs.writeFileSync(script, '@echo off\r\necho hi\r\n');
    const refused = create(nodeSpec('print.js', [], { file: script, args: [] }));
    await assert.rejects(refused.runner.start(), (error: unknown) => error instanceof BridgeFailure && error.code === 'invalid-params' && /shell: true/.test(error.message));
    const allowed = await runToEnd(nodeSpec('print.js', [], { file: `"${script}"`, args: [], shell: true }));
    assert.strictEqual(allowed.result.exitCode, 0);
    assert.match(allowed.out.stdout, /hi/);
  });

  test('isWindowsScript', () => {
    assert.ok(isWindowsScript('npm.cmd'));
    assert.ok(isWindowsScript('BUILD.BAT'));
    assert.ok(isWindowsScript('x.cmd '));
    assert.ok(!isWindowsScript('git.exe'));
    assert.ok(!isWindowsScript('npm'));
    assert.ok(!isWindowsScript('cmd'));
  });
});
