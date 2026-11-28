import * as assert from 'assert';
import { createStorageApi } from '../../../webview/persephone/storage-api';
import { makeDeps } from './helpers';

type Storage = {
  get(key: unknown): Promise<unknown>;
  set(key: unknown, value: unknown): Promise<void>;
  delete(key: unknown): Promise<boolean>;
  keys(): Promise<string[]>;
};

function setup() {
  const env = makeDeps();
  const api = createStorageApi(env.deps).api as { storage: Storage; clipboard: { writeText(text: unknown): Promise<void> } };
  return { ...env, storage: api.storage, clipboard: api.clipboard };
}

/** Plain: an `Error` with exactly Persephone's text, no `.code`, and not a TypeError/RangeError. */
const plain = (message: string) => (error: unknown) =>
  error instanceof Error && error.message === message && !('code' in error) && error.constructor === Error;

suite('persephone storage', () => {
  test('keys: Persephone messages, all plain Errors, and nothing is requested', async () => {
    const { storage, transport } = setup();
    await assert.rejects(storage.get(5), plain('Board storage keys must be strings.'));
    await assert.rejects(storage.set(undefined, 1), plain('Board storage keys must be strings.'));
    await assert.rejects(storage.delete({}), plain('Board storage keys must be strings.'));
    await assert.rejects(storage.get('a'.repeat(257)), plain('Board storage keys cannot exceed 256 characters.'));
    assert.strictEqual(transport.posted.length, 0);
  });

  test('values: every Persephone reason, validated in the page before any request', async () => {
    const { storage, transport } = setup();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    let deep: unknown = 1;
    for (let i = 0; i < 33; i++) {
      deep = [deep];
    }
    const cases: [unknown, string][] = [
      [NaN, 'Invalid board storage value: numbers must be finite.'],
      [Infinity, 'Invalid board storage value: numbers must be finite.'],
      [undefined, 'Invalid board storage value: only JSON values are supported.'],
      [() => 1, 'Invalid board storage value: only JSON values are supported.'],
      [10n, 'Invalid board storage value: only JSON values are supported.'],
      [new Date(), 'Invalid board storage value: objects must be plain objects.'],
      [{ a: undefined }, 'Invalid board storage value: only JSON values are supported.'],
      [cyclic, 'Invalid board storage value: cyclic values are not supported.'],
      [deep, 'Invalid board storage value: nesting cannot exceed 32 levels.'],
      [{ ['k'.repeat(257)]: 1 }, 'Invalid board storage value: object keys cannot exceed 256 characters.'],
    ];
    for (const [value, message] of cases) {
      await assert.rejects(storage.set('k', value), plain(message), message);
    }
    assert.strictEqual(transport.posted.length, 0);
  });

  test('the empty key and a 256-character key are accepted', async () => {
    const { storage, transport } = setup();
    const empty = storage.set('', 1);
    const long = storage.set('k'.repeat(256), 1);
    transport.respond(1, {});
    transport.respond(2, {});
    await Promise.all([empty, long]);
    assert.deepStrictEqual(transport.posted.map((request) => request.method), ['state.set', 'state.set']);
    assert.deepStrictEqual(transport.posted[0].params, { key: '', value: 1 });
  });

  test('get returns undefined for a missing key, the value (null included) for a stored one', async () => {
    const { storage, transport } = setup();
    const missing = storage.get('a');
    transport.respond(1, { found: false });
    assert.strictEqual(await missing, undefined);
    const stored = storage.get('b');
    transport.respond(2, { found: true, value: null });
    assert.strictEqual(await stored, null);
  });

  test('delete and keys map the wire results', async () => {
    const { storage, transport } = setup();
    const removed = storage.delete('a');
    transport.respond(1, { existed: true });
    assert.strictEqual(await removed, true);
    const keys = storage.keys();
    transport.respond(2, { keys: ['a', 'b'] });
    assert.deepStrictEqual(await keys, ['a', 'b']);
  });

  test('a host failure is a plain Error with the host message, whatever its bridge code', async () => {
    const { storage, transport } = setup();
    const tooBig = storage.set('k', 'v');
    transport.fail(1, 'limit-exceeded', 'Board storage exceeds the 1048576-byte limit.');
    await assert.rejects(tooBig, plain('Board storage exceeds the 1048576-byte limit.'));
    const internal = storage.get('k');
    transport.fail(2, 'internal', 'internal error');
    await assert.rejects(internal, plain('internal error'));
  });

  test('a request that times out is a plain "host unavailable" Error', async () => {
    const { storage } = setup();
    await assert.rejects(storage.get('k'), plain('Persephone host is unavailable.'));
  });

  test('clipboard.writeText forwards the text; the host message for a non-string is a plain Error', async () => {
    const { clipboard, transport } = setup();
    const ok = clipboard.writeText('hi');
    transport.respond(1, {});
    await ok;
    assert.deepStrictEqual(transport.posted[0], { channel: 'board', v: 1, id: 1, method: 'persephone.clipboard.writeText', params: { text: 'hi' } });
    const bad = clipboard.writeText(1);
    transport.fail(2, 'invalid-params', 'clipboard.writeText needs a string.');
    await assert.rejects(bad, plain('clipboard.writeText needs a string.'));
  });
});
