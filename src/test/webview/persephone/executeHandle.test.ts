// The copied `execute()` handle state machine: Persephone's rules, plus the one VS Code edit (the buffered-output cap).
import * as assert from 'assert';
import { RunnerError, bufferCapMessage, createExecuteHandle, type ExecuteHandleOptions, type ExecuteTransport } from '../../../webview/persephone/executeHandle';
import { RunnerChannel } from '../../../webview/persephone/executeTypes';
import type { IExecuteHandle, RunnerInboundChannel, RunnerInboundMsg, RunnerOutboundChannel, RunnerOutboundMsg } from '../../../webview/persephone/executeTypes';

function setup(options?: ExecuteHandleOptions) {
  const sent: Array<[RunnerOutboundChannel, RunnerOutboundMsg]> = [];
  let deliver: ((channel: RunnerInboundChannel, msg: RunnerInboundMsg) => void) | undefined;
  let unsubscribed = 0;
  const errors: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void errors.push(args);
  const transport: ExecuteTransport = {
    jobId: 'j1',
    label: 'persephone.execute',
    send: (channel, message) => void sent.push([channel, message]),
    subscribe: (callback) => {
      deliver = callback;
      return () => void unsubscribed++;
    },
  };
  const handle: IExecuteHandle = createExecuteHandle(transport, { command: 'x' }, options);
  const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
  return {
    handle,
    sent,
    errors,
    restore: () => (console.error = original),
    unsubscribed: () => unsubscribed,
    stdout: (data: Uint8Array | string) => deliver?.(RunnerChannel.stdout, { jobId: 'j1', chunk: typeof data === 'string' ? bytes(data) : data }),
    stderr: (data: string) => deliver?.(RunnerChannel.stderr, { jobId: 'j1', chunk: bytes(data) }),
    exit: (code: number | null = 0, signal: string | null = null) => deliver?.(RunnerChannel.exit, { jobId: 'j1', code, signal }),
    error: (message: string) => deliver?.(RunnerChannel.error, { jobId: 'j1', message }),
  };
}

suite('execute handle (copied state machine)', () => {
  let env: ReturnType<typeof setup>;
  teardown(() => env?.restore());

  test('sends start first, after subscribing', () => {
    env = setup();
    assert.strictEqual(env.sent[0][0], RunnerChannel.start);
    assert.deepStrictEqual(env.sent[0][1], { jobId: 'j1', command: 'x' });
  });

  test('getText collects stdout and resolves at exit', async () => {
    env = setup();
    const text = env.handle.getText();
    env.stdout('he');
    env.stdout('llo');
    env.exit(0);
    assert.strictEqual(await text, 'hello');
    assert.strictEqual(env.unsubscribed(), 1);
  });

  test('streaming replays the chunks that arrived before the listener, then goes live', () => {
    env = setup();
    env.stdout('a');
    const seen: string[] = [];
    env.handle.on('stdout', (chunk) => seen.push(new TextDecoder().decode(chunk)));
    env.stdout('b');
    assert.deepStrictEqual(seen, ['a', 'b']);
  });

  test('mixing: a listener after a getter throws, a getter after a listener rejects (it is an async function)', async () => {
    env = setup();
    void env.handle.getText();
    assert.throws(() => env.handle.on('stdout', () => undefined), /buffered mode; cannot attach a stdout\/stderr listener/);
    const other = setup();
    other.handle.on('stderr', () => undefined);
    await assert.rejects(other.handle.getBytes(), /streaming mode; getText\/getJson\/getBytes are unavailable/);
    await assert.rejects(other.handle.getJson(), /streaming mode/);
    other.restore();
  });

  test('exit and error replay synchronously when already finished; each fires once', () => {
    env = setup();
    env.exit(3, null);
    env.exit(4, null);
    const exits: unknown[] = [];
    env.handle.on('exit', (info) => exits.push(info));
    assert.deepStrictEqual(exits, [{ code: 3, signal: null }]);
    const failed = setup();
    failed.error('spawn ENOENT');
    failed.error('again');
    const errors: string[] = [];
    failed.handle.on('error', (info) => errors.push(info.message));
    assert.deepStrictEqual(errors, ['spawn ENOENT']);
    failed.restore();
  });

  test('getBytes rejects with a plain Error on an error event', async () => {
    env = setup();
    const bytes = env.handle.getBytes();
    env.error('boom');
    await assert.rejects(bytes, (error: Error) => error.constructor === Error && error.message === 'boom');
  });

  test('getJson: parses, a non-zero exit is a RunnerError with exitCode and stderr', async () => {
    env = setup();
    const ok = env.handle.getJson<{ a: number }>();
    env.stdout('{"a":1}');
    env.exit(0);
    assert.deepStrictEqual(await ok, { a: 1 });

    const bad = setup();
    const failing = bad.handle.getJson();
    bad.stderr('oops');
    bad.exit(2);
    await assert.rejects(failing, (error: RunnerError) => error instanceof RunnerError && error.exitCode === 2 && error.stderr === 'oops' && error.message === 'Command exited with code 2' && error.name === 'RunnerError');
    bad.restore();
  });

  test('getJson(pattern): the LAST match, capture group 1 when present, a global clone leaves the caller regex alone; no match is a RunnerError', async () => {
    env = setup();
    const pattern = /@@R@@(.*)/;
    const result = env.handle.getJson(pattern);
    env.stdout('@@R@@{"v":1}\nnoise\n@@R@@{"v":2}\n');
    env.exit(0);
    assert.deepStrictEqual(await result, { v: 2 });
    assert.strictEqual(pattern.lastIndex, 0);
    assert.strictEqual(pattern.global, false);

    const whole = setup();
    const wholeMatch = whole.handle.getJson(/\{.*\}/g);
    whole.stdout('x {"a":1} y');
    whole.exit(0);
    assert.deepStrictEqual(await wholeMatch, { a: 1 });
    whole.restore();

    const none = setup();
    const missing = none.handle.getJson(/@@NOPE@@(.*)/);
    none.stdout('text');
    none.exit(0);
    await assert.rejects(missing, (error: RunnerError) => error instanceof RunnerError && /pattern \/@@NOPE@@\(\.\*\)\/ not found in output/.test(error.message));
    none.restore();

    const invalid = setup();
    const parse = invalid.handle.getJson();
    invalid.stdout('not json');
    invalid.exit(0);
    await assert.rejects(parse, (error: RunnerError) => error instanceof RunnerError && /^Failed to parse JSON output: /.test(error.message));
    invalid.restore();
  });

  test('write, endStdin and kill are sent while running and are no-ops after finish', () => {
    env = setup();
    env.handle.write('in');
    env.handle.endStdin();
    env.handle.kill('SIGINT');
    assert.deepStrictEqual(
      env.sent.slice(1).map(([channel]) => channel),
      [RunnerChannel.stdin, RunnerChannel.endStdin, RunnerChannel.kill],
    );
    env.exit(0);
    env.handle.write('x');
    env.handle.endStdin();
    env.handle.kill();
    assert.strictEqual(env.sent.length, 4);
  });

  test('a throwing callback is logged and does not stop the others', () => {
    env = setup();
    const seen: number[] = [];
    env.handle.on('exit', () => {
      throw new Error('cb');
    });
    env.handle.on('exit', () => seen.push(1));
    env.exit(0);
    assert.deepStrictEqual(seen, [1]);
  });
});

suite('execute handle: the VS Code buffer cap (decision 12)', () => {
  let env: ReturnType<typeof setup>;
  teardown(() => env?.restore());

  test('buffered mode over the cap: the job is killed, an error event fires, the getter rejects with the named text', async () => {
    env = setup({ maxBufferedBytes: 10 });
    const errors: string[] = [];
    env.handle.on('error', (info) => errors.push(info.message));
    const text = env.handle.getText();
    env.stdout('123456');
    env.stdout('123456');
    await assert.rejects(text, (error: Error) => error.constructor === Error && error.message === bufferCapMessage('stdout', 10));
    assert.deepStrictEqual(errors, [bufferCapMessage('stdout', 10)]);
    assert.ok(env.sent.some(([channel]) => channel === RunnerChannel.kill), 'kill sent');
    assert.strictEqual(env.unsubscribed(), 1);
    env.exit(0); // the killed job's exit arrives late: ignored
    assert.strictEqual(errors.length, 1);
  });

  test('exactly the cap is fine', async () => {
    env = setup({ maxBufferedBytes: 10 });
    const bytes = env.handle.getBytes();
    env.stdout('1234567890');
    env.exit(0);
    assert.strictEqual((await bytes).length, 10);
  });

  test('buffered getJson over the cap rejects with a RunnerError carrying the text', async () => {
    env = setup({ maxBufferedBytes: 4 });
    const json = env.handle.getJson();
    env.stdout('{"aaaa":1}');
    await assert.rejects(json, (error: RunnerError) => error instanceof RunnerError && error.message === bufferCapMessage('stdout', 4));
  });

  test('stderr is capped per stream too', async () => {
    env = setup({ maxBufferedBytes: 4 });
    const text = env.handle.getText();
    env.stderr('abcde');
    await assert.rejects(text, (error: Error) => error.message === bufferCapMessage('stderr', 4));
  });

  test('streaming mode is not capped', () => {
    env = setup({ maxBufferedBytes: 4 });
    let total = 0;
    env.handle.on('stdout', (chunk) => (total += chunk.length));
    for (let i = 0; i < 5; i++) {
      env.stdout('abcdefgh');
    }
    assert.strictEqual(total, 40);
    assert.strictEqual(env.sent.filter(([channel]) => channel === RunnerChannel.kill).length, 0);
  });

  test('idle mode over the cap releases the chunks and keeps the job running; a later listener gets live chunks only', () => {
    env = setup({ maxBufferedBytes: 4 });
    env.stdout('abc');
    env.stdout('defg'); // overflow: the held "abc" is released
    assert.strictEqual(env.sent.filter(([channel]) => channel === RunnerChannel.kill).length, 0);
    const seen: string[] = [];
    env.handle.on('stdout', (chunk) => seen.push(new TextDecoder().decode(chunk)));
    assert.deepStrictEqual(seen, []);
    env.stdout('live');
    assert.deepStrictEqual(seen, ['live']);
  });

  test('idle overflow then a getter: killed with the same message', async () => {
    env = setup({ maxBufferedBytes: 4 });
    env.stdout('abcdefg');
    const text = env.handle.getText();
    await assert.rejects(text, (error: Error) => error.message === bufferCapMessage('stdout', 4));
    assert.ok(env.sent.some(([channel]) => channel === RunnerChannel.kill));
  });

  test('without the option nothing is capped', async () => {
    env = setup();
    const bytes = env.handle.getBytes();
    env.stdout(new Uint8Array(1_000_000));
    env.exit(0);
    assert.strictEqual((await bytes).length, 1_000_000);
  });
});
