import * as assert from 'assert';
import { PageCommandError, parseWaitForArgs } from '../../debug/pageCommandProtocol';
import { startWait } from '../../webview/pageWait';
import { el, setup, type FakeEnv } from './fakeDom';

const wait = (env: FakeEnv, args: Record<string, unknown>) => startWait(parseWaitForArgs(args), env);

async function outcome(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    (value) => value,
    (error: unknown) => (error instanceof PageCommandError ? `${error.code}: ${error.message}` : error),
  );
}

suite('pageWait', () => {
  test('succeeds at once when the condition already holds, leaving no timer or observer', async () => {
    const { env } = setup();
    env.visibleText = 'Hello world';
    const result = await wait(env, { text: 'world' }).promise;
    assert.deepStrictEqual(result, { ok: true, elapsedMs: 0 });
    assert.strictEqual(env.timers.pending.size, 0);
    assert.strictEqual(env.observers.size, 0);
  });

  test('succeeds on a DOM mutation', async () => {
    const { env } = setup();
    const handle = wait(env, { text: 'ready' });
    assert.strictEqual(env.observers.size, 1);
    env.visibleText = 'ready';
    env.mutate();
    assert.deepStrictEqual(await handle.promise, { ok: true, elapsedMs: 0 });
    assert.strictEqual(env.timers.pending.size, 0);
    assert.strictEqual(env.observers.size, 0);
  });

  test('succeeds on the interval fallback and reports the elapsed time', async () => {
    const { env } = setup();
    const handle = wait(env, { text: 'ready' });
    env.timers.advance(250);
    env.visibleText = 'ready';
    env.timers.advance(100);
    assert.deepStrictEqual(await handle.promise, { ok: true, elapsedMs: 300 });
    assert.strictEqual(env.timers.pending.size, 0);
  });

  test('selector: needs a visible match; both conditions must hold', async () => {
    const late = el('div', { id: 'late', hidden: '' });
    const { env } = setup(late);
    const handle = wait(env, { selector: '#late', text: 'go' });
    env.visibleText = 'go';
    env.mutate();
    env.timers.advance(0);
    delete late.attrs.hidden;
    env.mutate();
    assert.deepStrictEqual(await handle.promise, { ok: true, elapsedMs: 0 });
  });

  test('gone: waits until the text or selector disappears', async () => {
    const spinner = el('div', { id: 'spin' });
    const { env } = setup(spinner);
    const handle = wait(env, { selector: '#spin', gone: true });
    env.timers.advance(200);
    spinner.attrs.hidden = '';
    env.timers.advance(100);
    assert.deepStrictEqual(await handle.promise, { ok: true, elapsedMs: 300 });
    env.visibleText = 'loading';
    const text = wait(env, { text: 'loading', gone: true });
    env.visibleText = '';
    env.mutate();
    assert.deepStrictEqual(await text.promise, { ok: true, elapsedMs: 0 });
  });

  test('timeout: the code, the message and no leaked observer or timer', async () => {
    const { env } = setup();
    const handle = wait(env, { text: 'never', selector: '.y', timeoutMs: 500 });
    env.timers.advance(500);
    assert.strictEqual(await outcome(handle.promise), 'timeout: text "never" not found, selector ".y": 0 visible matches after 500 ms');
    assert.strictEqual(env.timers.pending.size, 0);
    assert.strictEqual(env.observers.size, 0);
  });

  test('cancel stops the observer and the timers', () => {
    const { env } = setup();
    const handle = wait(env, { text: 'x' });
    handle.cancel();
    assert.strictEqual(env.timers.pending.size, 0);
    assert.strictEqual(env.observers.size, 0);
  });

  test('invalid arguments and selectors', () => {
    const { env } = setup();
    assert.throws(() => wait(env, {}), (error: unknown) => error instanceof PageCommandError && error.code === 'invalid-params');
    assert.throws(() => wait(env, { selector: 'a!!b' }), (error: unknown) => error instanceof PageCommandError && error.code === 'invalid-selector');
  });

  test('timeoutMs is clamped to 30000', () => {
    assert.strictEqual(parseWaitForArgs({ text: 'x', timeoutMs: 999_999 }).timeoutMs, 30_000);
    assert.strictEqual(parseWaitForArgs({ text: 'x' }).timeoutMs, 5000);
  });
});

suite('pageWait: state', () => {
  test('attached: any match counts, even a hidden one; detached: no match at all', async () => {
    const hidden = el('div', { id: 'h', hidden: '' });
    const { env } = setup(hidden);
    assert.deepStrictEqual(await wait(env, { selector: '#h', state: 'attached' }).promise, { ok: true, elapsedMs: 0 });
    const gone = wait(env, { selector: '#h', state: 'detached' });
    assert.strictEqual(env.observers.size, 1);
    env.body.childNodes.length = 0;
    env.mutate();
    assert.deepStrictEqual(await gone.promise, { ok: true, elapsedMs: 0 });
    assert.deepStrictEqual(await wait(env, { selector: '#h', state: 'detached' }).promise, { ok: true, elapsedMs: 0 });
  });

  test('visible: needs a visible match, on mutation', async () => {
    const box = el('div', { id: 'v', hidden: '' });
    const { env } = setup(box);
    const handle = wait(env, { selector: '#v', state: 'visible' });
    assert.strictEqual(env.observers.size, 1);
    delete box.attrs.hidden;
    env.mutate();
    assert.deepStrictEqual(await handle.promise, { ok: true, elapsedMs: 0 });
  });

  test('hidden: no match, or no visible match, holds at once; a visible one waits', async () => {
    const box = el('div', { id: 'v' });
    const { env } = setup(box);
    assert.deepStrictEqual(await wait(env, { selector: '#missing', state: 'hidden' }).promise, { ok: true, elapsedMs: 0 });
    const handle = wait(env, { selector: '#v', state: 'hidden' });
    assert.strictEqual(env.observers.size, 1);
    box.attrs.hidden = '';
    env.mutate();
    assert.deepStrictEqual(await handle.promise, { ok: true, elapsedMs: 0 });
  });

  test('state with text: both must hold', async () => {
    const box = el('div', { id: 'v' });
    const { env } = setup(box);
    const handle = wait(env, { selector: '#v', state: 'visible', text: 'ready' });
    env.mutate();
    env.visibleText = 'ready';
    env.mutate();
    assert.deepStrictEqual(await handle.promise, { ok: true, elapsedMs: 0 });
  });

  test('the timeout message names the state; without state it is unchanged', async () => {
    const { env } = setup(el('div', { id: 'v' }));
    const detached = wait(env, { selector: '#v', state: 'detached', timeoutMs: 300 });
    env.timers.advance(300);
    assert.strictEqual(await outcome(detached.promise), 'timeout: selector "#v" (state detached): 1 matches after 300 ms');
    const hidden = wait(env, { selector: '#v', state: 'hidden', timeoutMs: 300 });
    env.timers.advance(300);
    assert.strictEqual(await outcome(hidden.promise), 'timeout: selector "#v" (state hidden): 1 visible matches after 300 ms');
  });

  test('textGone and timeout spellings behave like gone and timeoutMs; a state with a missing selector is refused', async () => {
    const { env } = setup();
    env.visibleText = 'Saving';
    const handle = wait(env, { textGone: 'Saving', timeout: 400 });
    env.visibleText = '';
    env.mutate();
    assert.deepStrictEqual(await handle.promise, { ok: true, elapsedMs: 0 });
    assert.throws(() => wait(env, { text: 'x', state: 'hidden' }), (error: unknown) => error instanceof PageCommandError && error.code === 'invalid-params');
  });
});
