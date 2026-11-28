import * as assert from 'assert';
import { createSettingsApi } from '../../../webview/persephone/settings-api';
import { makeDeps } from './helpers';

type Settings = { get(id: unknown): Promise<unknown>; onChange(callback: (change: { id: string; value: unknown }) => void): () => void };

function setup() {
  const env = makeDeps();
  return { ...env, settings: (createSettingsApi(env.deps).api as { settings: Settings }).settings };
}

suite('persephone settings', () => {
  test('get forwards the id as given (the host trims it) and resolves a scalar', async () => {
    const { settings, transport } = setup();
    const value = settings.get(' theme ');
    assert.strictEqual(transport.posted[0].method, 'persephone.settings.get');
    assert.deepStrictEqual(transport.posted[0].params, { id: ' theme ' });
    transport.respond(1, { value: 'dark' });
    assert.strictEqual(await value, 'dark');
    const num = settings.get('n');
    transport.respond(2, { value: 3 });
    assert.strictEqual(await num, 3);
    const flag = settings.get('f');
    transport.respond(3, { value: false });
    assert.strictEqual(await flag, false);
  });

  test('a non-scalar reply rejects with the malformed-response Error', async () => {
    const { settings, transport } = setup();
    for (const [index, reply] of [{ value: { a: 1 } }, { value: null }, {}, { value: NaN }].entries()) {
      const pending = settings.get('x');
      transport.respond(index + 1, reply);
      await assert.rejects(pending, { message: 'Malformed persephone.settings.get() response.' });
    }
  });

  test('host failures are plain Errors with the host text', async () => {
    const { settings, transport } = setup();
    const pending = settings.get('nope');
    transport.fail(1, 'invalid-params', 'Unknown or malformed board setting "nope".');
    await assert.rejects(pending, (error: unknown) => error instanceof Error && error.message === 'Unknown or malformed board setting "nope".' && !('code' in error));
  });

  test('onChange unbatches the host event to one callback per item and returns an unsubscribe', () => {
    const { settings, transport } = setup();
    const seen: unknown[] = [];
    const off = settings.onChange((change) => void seen.push(change));
    transport.event('settings.change', { changes: [{ id: 'a', value: 1 }, { id: 'b', value: 'x' }] });
    assert.deepStrictEqual(seen, [{ id: 'a', value: 1 }, { id: 'b', value: 'x' }]);
    off();
    transport.event('settings.change', { changes: [{ id: 'c', value: true }] });
    assert.strictEqual(seen.length, 2);
  });

  test('onChange drops malformed items silently and does not replay', () => {
    const { settings, transport } = setup();
    const seen: unknown[] = [];
    settings.onChange((change) => void seen.push(change));
    assert.deepStrictEqual(seen, [], 'no replay');
    transport.event('settings.change', {
      changes: [{ id: '  ', value: 1 }, { id: 5, value: 1 }, { id: 'a', value: { x: 1 } }, { id: 'b', value: null }, { id: 'c', value: Infinity }, null, { id: 'ok', value: 'v' }],
    });
    transport.event('settings.change', { changes: 'nope' });
    transport.event('settings.change', undefined);
    assert.deepStrictEqual(seen, [{ id: 'ok', value: 'v' }]);
  });

  test('a throwing onChange callback does not stop the others', () => {
    const logged: unknown[][] = [];
    const env = makeDeps({ log: { error: (...args: unknown[]) => void logged.push(args), warn: () => undefined } });
    const settings = (createSettingsApi(env.deps).api as { settings: Settings }).settings;
    const seen: unknown[] = [];
    settings.onChange(() => {
      throw new Error('boom');
    });
    settings.onChange((change) => void seen.push(change));
    env.transport.event('settings.change', { changes: [{ id: 'a', value: 1 }] });
    assert.strictEqual(seen.length, 1);
    assert.strictEqual(logged.length, 1);
    assert.strictEqual(logged[0][0], 'persephone.settings.onChange callback error:');
  });
});
