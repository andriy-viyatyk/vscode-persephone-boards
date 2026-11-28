import * as assert from 'assert';
import * as vm from 'vm';
import { ForwardError } from '../../vision/forwardError';
import { buildForwardExpression, createForwardClient, probeForwardHook, scrubToken, type ForwardConnection } from '../../vision/forwardClient';
import { FORWARD_HOOK_NAME } from '../../vision/forwardHook';
import type { EvaluateOutcome, InspectorEvaluator } from '../../vision/inspectorEvaluator';

const TOKEN = 'f'.repeat(64);
const CONNECTION: ForwardConnection = { inspectPort: 9300, token: TOKEN };

class FakeEvaluator implements InspectorEvaluator {
  calls: Array<{ port: number; expression: string; timeoutMs: number }> = [];
  answer: () => Promise<EvaluateOutcome> = async () => ({ value: JSON.stringify({ v: 1, ok: true, kind: 'read' }) });
  async evaluate(port: number, expression: string, options: { timeoutMs: number }): Promise<EvaluateOutcome> {
    this.calls.push({ port, expression, timeoutMs: options.timeoutMs });
    return this.answer();
  }
}

function make(state = 'running', connection: ForwardConnection | null = CONNECTION) {
  const evaluator = new FakeEvaluator();
  const client = createForwardClient({ connection: () => connection ?? undefined, state: () => state, evaluator });
  return { evaluator, client };
}

const reply = (body: Record<string, unknown>) => async (): Promise<EvaluateOutcome> => ({ value: JSON.stringify({ v: 1, ...body }) });

async function failure(promise: Promise<unknown>): Promise<ForwardError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ForwardError, String(error));
    return error;
  }
  throw new Error('expected a ForwardError');
}

suite('forwardClient', () => {
  test('the token appears only inside the expression: never in a value, an error message or a thrown exception text', async () => {
    const { evaluator, client } = make();
    await client.classify({ path: 'a.b' });
    assert.ok(evaluator.calls[0].expression.includes(TOKEN));
    evaluator.answer = async () => ({ exception: `Error: bad ${TOKEN} here` });
    const exception = await failure(client.classify({ path: 'a' }));
    assert.strictEqual(exception.code, 'evaluate-exception');
    assert.ok(!exception.message.includes(TOKEN) && exception.message.includes('[token]'));
    evaluator.answer = async () => {
      throw new ForwardError('unreachable', `refused near ${TOKEN}`);
    };
    assert.ok(!(await failure(client.classify({ path: 'a' }))).message.includes(TOKEN));
    evaluator.answer = reply({ ok: false, code: 'internal', message: `oops ${TOKEN}` });
    const internal = await failure(client.invoke({ path: 'a', expect: 'read', timeoutMs: 1000 }));
    assert.ok(!internal.message.includes(TOKEN) && internal.message.includes('oops'));
    evaluator.answer = async () => ({ value: `garbage ${TOKEN}` });
    assert.ok(!(await failure(client.classify({ path: 'a' }))).message.includes(TOKEN));
    assert.strictEqual(scrubToken(`x ${TOKEN} y ${TOKEN}`, TOKEN), 'x [token] y [token]');
  });

  test('the payload is a JSON literal: quotes, backticks, </script> and U+2028 round-trip through a real evaluation', async () => {
    const nasty = `a"b'c\`d</script>e${String.fromCharCode(0x2028)}f${String.fromCharCode(0x2029)}g\\h\n`;
    const received: unknown[] = [];
    const sandbox = {
      globalThis: {} as Record<string, unknown>,
      JSON,
      String,
    };
    sandbox.globalThis[FORWARD_HOOK_NAME] = async (payload: unknown) => {
      received.push(payload);
      return JSON.stringify({ v: 1, ok: true, kind: 'read' });
    };
    const expression = buildForwardExpression({ v: 1, token: TOKEN, op: 'classify', path: nasty });
    assert.ok(!expression.includes(String.fromCharCode(0x2028)) && !expression.includes(String.fromCharCode(0x2029)));
    const result = await vm.runInNewContext(expression, sandbox);
    assert.strictEqual(JSON.parse(result).kind, 'read');
    assert.strictEqual((received[0] as { path: string }).path, nasty);
    // a missing hook and a throwing hook come back as JSON, not as an exception
    const missing = await vm.runInNewContext(expression, { globalThis: {}, JSON, String });
    assert.strictEqual(JSON.parse(missing).code, 'hook-missing');
    const throwing = await vm.runInNewContext(expression, {
      globalThis: {
        [FORWARD_HOOK_NAME]: async () => {
          throw new Error('inner');
        },
      },
      JSON,
      String,
    });
    assert.deepStrictEqual([JSON.parse(throwing).code, JSON.parse(throwing).message], ['internal', 'inner']);
  });

  test('classify then invoke: arguments, expect and timeout reach the evaluator', async () => {
    const { evaluator, client } = make();
    await client.classify({ path: 'a.b', args: [1] });
    evaluator.answer = reply({ ok: true, blocks: ['b1'], images: [], isError: false });
    const outcome = await client.invoke({ path: 'a.b', args: [1], maxLength: 700, expect: 'mutation', timeoutMs: 4321 });
    assert.deepStrictEqual(outcome, { blocks: ['b1'], images: [], isError: false });
    assert.deepStrictEqual(evaluator.calls.map((call) => call.timeoutMs), [5000, 4321]);
    assert.ok(evaluator.calls.every((call) => call.port === 9300));
    const sent = (expression: string) => JSON.parse(/h\((\{.*\})\)\}catch/.exec(expression)![1]);
    assert.deepStrictEqual(sent(evaluator.calls[0].expression), { v: 1, token: TOKEN, op: 'classify', path: 'a.b', args: [1] });
    assert.deepStrictEqual(sent(evaluator.calls[1].expression), { v: 1, token: TOKEN, op: 'invoke', expect: 'mutation', path: 'a.b', args: [1], maxLength: 700 });
  });

  test('images are decoded from base64 into bytes', async () => {
    const { evaluator, client } = make();
    evaluator.answer = reply({ ok: true, blocks: ['m'], images: [{ mimeType: 'image/png', bytes: 3, data: Buffer.from([7, 8, 9]).toString('base64') }], isError: false });
    const outcome = await client.invoke({ path: 'x', expect: 'read', timeoutMs: 1000 });
    assert.deepStrictEqual(Array.from(outcome.images[0].bytes), [7, 8, 9]);
    assert.strictEqual(outcome.images[0].mimeType, 'image/png');
  });

  test('not running, every state, and no connection: nothing is evaluated', async () => {
    for (const [state, text] of [['stopped', 'testInstance.start()'], ['starting', 'still starting'], ['exited', 'was closed'], ['crashed', 'crashed'], ['stopping', 'state stopping']]) {
      const { evaluator, client } = make(state);
      const error = await failure(client.classify({ path: 'a' }));
      assert.ok(error.code === 'not-running' && error.message.includes(text), `${state}: ${error.message}`);
      assert.strictEqual(evaluator.calls.length, 0);
    }
    const { evaluator, client } = make('running', null);
    assert.strictEqual((await failure(client.invoke({ path: 'a', expect: 'read', timeoutMs: 1000 }))).code, 'not-running');
    assert.strictEqual(evaluator.calls.length, 0);
  });

  test('the error table: unreachable and timeout from the evaluator, hook-missing, bad-token, too-large, malformed and non-string replies', async () => {
    const { evaluator, client } = make();
    const run = () => client.classify({ path: 'a' });
    evaluator.answer = async () => {
      throw new ForwardError('unreachable', 'Cannot reach it');
    };
    assert.strictEqual((await failure(run())).code, 'unreachable');
    evaluator.answer = async () => {
      throw new ForwardError('timeout', 'Timed out after 5 s. not cancelled');
    };
    const timeout = await failure(run());
    assert.ok(timeout.code === 'timeout' && timeout.message.includes('5 s'));
    evaluator.answer = async () => {
      throw new Error('plain failure');
    };
    assert.strictEqual((await failure(run())).code, 'unreachable');
    evaluator.answer = reply({ ok: false, code: 'hook-missing' });
    assert.ok((await failure(run())).message.includes('has not activated yet'));
    evaluator.answer = reply({ ok: false, code: 'bad-token' });
    const badToken = await failure(run());
    assert.ok(badToken.code === 'bad-token' && badToken.message.includes('Stop and start it again'));
    evaluator.answer = reply({ ok: false, code: 'too-large', message: 'The result is 15.0 MB (limit 12 MB). Narrow the path or lower maxLength.' });
    assert.ok((await failure(run())).message.includes('15.0 MB'));
    for (const value of ['not json', JSON.stringify({ v: 2, ok: true }), JSON.stringify([1]), 42, undefined]) {
      evaluator.answer = async () => ({ value });
      const error = await failure(run());
      assert.ok(error.code === 'bad-response' && error.message.includes('different version'), String(value));
    }
    evaluator.answer = reply({ ok: true, kind: 'weird' });
    assert.strictEqual((await failure(run())).code, 'bad-response');
    evaluator.answer = reply({ ok: true, blocks: 'no', images: [], isError: false });
    assert.strictEqual((await failure(client.invoke({ path: 'a', expect: 'read', timeoutMs: 1000 }))).code, 'bad-response');
  });

  test('probeForwardHook: true only when classify of the empty path answers read; failures are false', async () => {
    const evaluator = new FakeEvaluator();
    assert.strictEqual(await probeForwardHook(evaluator, CONNECTION), true);
    assert.strictEqual(evaluator.calls[0].timeoutMs, 2000);
    evaluator.answer = reply({ ok: false, code: 'hook-missing' });
    assert.strictEqual(await probeForwardHook(evaluator, CONNECTION), false);
    evaluator.answer = async () => {
      throw new Error('refused');
    };
    assert.strictEqual(await probeForwardHook(evaluator, CONNECTION), false);
  });
});
