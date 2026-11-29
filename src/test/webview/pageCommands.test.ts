import * as assert from 'assert';
import { PageCommandError } from '../../debug/pageCommandProtocol';
import { createPageCommands } from '../../webview/pageCommands';
import { el, setup } from './fakeDom';

async function code(promise: unknown): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return error instanceof PageCommandError ? error.code : 'other';
  }
  return undefined;
}

suite('pageCommands', () => {
  test('the handler map has exactly the ten commands', () => {
    const { env } = setup();
    assert.deepStrictEqual(Object.keys(createPageCommands(env).handlers).sort(), ['check', 'click', 'eval', 'pressKey', 'screenshot', 'select', 'snapshot', 'type', 'uncheck', 'waitFor']);
  });

  test('arguments are validated with invalid-params', async () => {
    const { env } = setup();
    const { handlers } = createPageCommands(env);
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.click({}))), 'invalid-params');
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.type({ target: 'x' }))), 'invalid-params');
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.waitFor({}))), 'invalid-params');
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.eval({ code: 5 }))), 'invalid-params');
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.snapshot({ maxDepth: 'x' }))), 'invalid-params');
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.click({ target: 'x', button: 'back' }))), 'invalid-params');
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.pressKey({}))), 'invalid-params');
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.pressKey({ key: 'Entr' }))), 'invalid-params');
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.select({ target: 'x' }))), 'invalid-params');
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.check({}))), 'invalid-params');
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.uncheck({}))), 'invalid-params');
  });

  test('snapshot and click share one RefTable', async () => {
    const button = el('button', {}, ['Go']);
    const { env } = setup(button);
    const { handlers } = createPageCommands(env);
    assert.strictEqual(await code(Promise.resolve().then(() => handlers.click({ target: 'e1' }))), 'no-snapshot');
    const snapshot = handlers.snapshot({}) as { text: string };
    assert.ok(snapshot.text.includes('button "Go" [e1]'));
    const pending = handlers.click({ target: 'e1' }) as Promise<{ ok: boolean }>;
    env.timers.advance(1);
    assert.strictEqual((await pending).ok, true);
    assert.ok(env.events.some((event) => event.type === 'native-click' && event.node === button));
  });

  test('dispose cancels pending waits', () => {
    const { env } = setup();
    const commands = createPageCommands(env);
    void commands.handlers.waitFor({ text: 'never' });
    assert.ok(env.timers.pending.size > 0 && env.observers.size === 1);
    commands.dispose();
    assert.strictEqual(env.timers.pending.size, 0);
    assert.strictEqual(env.observers.size, 0);
  });
});
