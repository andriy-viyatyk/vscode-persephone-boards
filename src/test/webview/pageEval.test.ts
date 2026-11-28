import * as assert from 'assert';
import { EVAL_RESULT_MAX, PageCommandError, parseEvalArgs } from '../../debug/pageCommandProtocol';
import { createEvalRunner, type EvalRunner } from '../../webview/pageEval';
import { setup, type FakeEnv } from './fakeDom';

type Thunk = () => unknown;

/** Simulates the browser: runs the registered global with a scripted thunk, or reports a parse error. */
function browser(env: FakeEnv, runner: EvalRunner, script: (code: string) => { thunk: Thunk } | { syntaxError: string } | 'blocked'): void {
  env.scriptHandler = (code, fakeEnv) => {
    const outcome = script(code);
    if (outcome === 'blocked') {
      return;
    }
    if ('syntaxError' in outcome) {
      assert.ok(runner.ignoreError({ message: outcome.syntaxError, error: new SyntaxError(outcome.syntaxError) }), 'the injection window swallows the error');
      return;
    }
    const [name, deliver] = [...fakeEnv.globals.entries()][0];
    assert.ok(code.startsWith(`${name}(`), 'the wrapper calls the one-time global');
    (deliver as (thunk: Thunk) => void)(outcome.thunk);
  };
}

const run = (runner: EvalRunner, env: FakeEnv, code: string, timeoutMs?: number) => {
  const promise = runner.run(parseEvalArgs({ code, timeoutMs }));
  return { promise, env };
};

async function failure(promise: Promise<unknown>): Promise<PageCommandError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof PageCommandError, String(error));
    return error;
  }
  throw new Error('expected a failure');
}

suite('pageEval', () => {
  test('expression form first; the thunk result is typed and formatted', async () => {
    const { env } = setup();
    const runner = createEvalRunner(env);
    browser(env, runner, () => ({ thunk: () => 2 }));
    assert.deepStrictEqual(await run(runner, env, '1+1').promise, { type: 'number', text: '2', truncated: false });
    assert.strictEqual(env.scripts.length, 1);
    assert.ok(env.scripts[0].includes('return (1+1\n)'));
  });

  test('a SyntaxError in the expression form retries as statements', async () => {
    const { env } = setup();
    const runner = createEvalRunner(env);
    browser(env, runner, (code) => (code.includes('return (') ? { syntaxError: 'Unexpected token' } : { thunk: () => 'done' }));
    const result = await run(runner, env, 'const x = 1; return "done"').promise;
    assert.deepStrictEqual(result, { type: 'string', text: 'done', truncated: false });
    assert.strictEqual(env.scripts.length, 2);
    assert.ok(env.scripts[1].includes('async function(){ const x = 1;'));
  });

  test('both forms failing is eval-syntax with the second message; no signal is eval-unavailable', async () => {
    const { env } = setup();
    const runner = createEvalRunner(env);
    browser(env, runner, (code) => ({ syntaxError: code.includes('return (') ? 'first' : 'second' }));
    const error = await failure(run(runner, env, 'foo(').promise);
    assert.strictEqual(error.code, 'eval-syntax');
    assert.strictEqual(error.message, 'second');
    browser(env, runner, () => 'blocked');
    assert.strictEqual((await failure(run(runner, env, '1').promise)).code, 'eval-unavailable');
  });

  test('token window: the global exists only during the injection, a second delivery is ignored, names differ per call', async () => {
    const { env } = setup();
    const runner = createEvalRunner(env);
    const names: string[] = [];
    env.scriptHandler = (_code, fakeEnv) => {
      const [name, deliver] = [...fakeEnv.globals.entries()][0];
      names.push(name);
      assert.ok(name.startsWith('__pb') && name.length === 4 + 32);
      (deliver as (thunk: Thunk) => void)(() => 'first');
      (deliver as (thunk: Thunk) => void)(() => 'second');
    };
    const a = await run(runner, env, 'x').promise;
    assert.strictEqual(a.text, 'first');
    assert.strictEqual(env.globals.size, 0, 'deleted right after the append');
    await run(runner, env, 'y').promise;
    assert.notStrictEqual(names[0], names[1]);
  });

  test('ignoreError is true only inside the injection window', () => {
    const { env } = setup();
    const runner = createEvalRunner(env);
    assert.strictEqual(runner.ignoreError({ message: 'x', error: new SyntaxError('x') }), false);
    let inside: boolean | undefined;
    env.scriptHandler = () => {
      inside = runner.ignoreError({ message: 'boom' });
    };
    void runner.run(parseEvalArgs({ code: '1' })).catch(() => undefined);
    assert.strictEqual(inside, true);
    assert.strictEqual(runner.ignoreError({ message: 'x' }), false);
  });

  test('a thrown Error is eval-error with its stack; a thrown string; a rejected promise', async () => {
    const { env } = setup();
    const runner = createEvalRunner(env);
    const error = new TypeError('bad thing');
    browser(env, runner, () => ({ thunk: () => { throw error; } }));
    const thrown = await failure(run(runner, env, 'x').promise);
    assert.strictEqual(thrown.code, 'eval-error');
    assert.ok(thrown.message.includes('TypeError: bad thing') && thrown.message.includes('at '));
    browser(env, runner, () => ({ thunk: () => { throw 'plain'; } }));
    assert.strictEqual((await failure(run(runner, env, 'x').promise)).message, 'plain');
    browser(env, runner, () => ({ thunk: () => Promise.reject(new RangeError('later')) }));
    assert.ok((await failure(run(runner, env, 'x').promise)).message.startsWith('RangeError: later'));
  });

  test('an async value is awaited', async () => {
    const { env } = setup();
    const runner = createEvalRunner(env);
    browser(env, runner, () => ({ thunk: () => Promise.resolve({ a: [1, 2] }) }));
    assert.deepStrictEqual(await run(runner, env, 'x').promise, { type: 'object', text: '{ a: [1, 2] }', truncated: false });
  });

  test('timeout leaves the thunk running and clears its timer', async () => {
    const { env } = setup();
    const runner = createEvalRunner(env);
    let started = false;
    browser(env, runner, () => ({ thunk: () => { started = true; return new Promise(() => undefined); } }));
    const pending = run(runner, env, 'x', 500).promise;
    env.timers.advance(500);
    const error = await failure(pending);
    assert.strictEqual(error.code, 'timeout');
    assert.ok(started);
    assert.strictEqual(env.timers.pending.size, 0);
  });

  test('result types, a large string is truncated at 8000, cycles and getters are safe', async () => {
    const { env } = setup();
    const runner = createEvalRunner(env);
    const cases: [unknown, string, string][] = [
      [undefined, 'undefined', 'undefined'],
      [null, 'null', 'null'],
      [true, 'boolean', 'true'],
      [10n, 'bigint', '10n'],
      [Symbol('s'), 'symbol', 'Symbol(s)'],
      [() => 1, 'function', '[Function (anonymous)]'],
      [[1, 'a'], 'array', '[1, "a"]'],
      [{ nodeType: 1, tagName: 'DIV', id: 'x', className: '' }, 'element', '<div id="x">'],
    ];
    for (const [value, type, text] of cases) {
      browser(env, runner, () => ({ thunk: () => value }));
      const result = await run(runner, env, 'x').promise;
      assert.strictEqual(result.type, type);
      assert.strictEqual(result.text, text);
    }
    const cyclic: Record<string, unknown> = { n: 1 };
    cyclic.self = cyclic;
    Object.defineProperty(cyclic, 'g', { get: () => { throw new Error('no'); }, enumerable: true });
    browser(env, runner, () => ({ thunk: () => cyclic }));
    assert.strictEqual((await run(runner, env, 'x').promise).text, '{ n: 1, self: [Circular], g: [Getter] }');
    browser(env, runner, () => ({ thunk: () => 's'.repeat(EVAL_RESULT_MAX + 500) }));
    const big = await run(runner, env, 'x').promise;
    assert.strictEqual(big.truncated, true);
    assert.ok(big.text.startsWith('s'.repeat(EVAL_RESULT_MAX)) && big.text.endsWith('... (+500 chars)'));
  });

  test('a replaced Promise, JSON or Array.isArray in the page does not matter', async () => {
    const { env } = setup();
    const runner = createEvalRunner(env);
    const settled = Promise.resolve({ list: ['x'] });
    browser(env, runner, () => ({ thunk: () => settled }));
    const realPromise = globalThis.Promise;
    const realStringify = JSON.stringify;
    const realIsArray = Array.isArray;
    try {
      (globalThis as { Promise: unknown }).Promise = function Hijacked() { throw new Error('hijacked'); };
      JSON.stringify = () => 'HIJACKED';
      Array.isArray = (() => false) as never;
      const result = await run(runner, env, 'x').promise;
      assert.strictEqual(result.text, '{ list: ["x"] }');
      assert.strictEqual(result.type, 'object');
    } finally {
      (globalThis as { Promise: unknown }).Promise = realPromise;
      JSON.stringify = realStringify;
      Array.isArray = realIsArray;
    }
  });
});
