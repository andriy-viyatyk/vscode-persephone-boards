import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import type { SettingsChangeEvent } from '../../settings/boardSettingsService';
import { createFakeSettings, FakeSecrets } from '../helpers/fakeSettings';
import { FakeMemento } from '../helpers/fakeMemento';
import { makeBoardEntry } from '../helpers/testPermissions';

const DECLARATIONS = [
  { id: 'flag', type: 'boolean', default: true },
  { id: 'count', type: 'number', default: 3 },
  { id: 'mode', type: 'string', default: 'fast', options: ['fast', 'slow'] },
  { id: 'name', type: 'string', default: 'dflt' },
  { id: 'token', type: 'string', default: '', secret: true },
  { id: 'constructor', type: 'string', default: 'c-default' },
  { id: 'toString', type: 'string', default: 't-default' },
  { id: 'hasOwnProperty', type: 'number', default: 1 },
  { id: 'valueOf', type: 'boolean', default: false },
];

suite('BoardSettingsService', () => {
  let memento: FakeMemento;
  let secrets: FakeSecrets;
  let events: SettingsChangeEvent[];
  let service: ReturnType<typeof createFakeSettings>;
  const entry = makeBoardEntry('author/board', {}, { settings: DECLARATIONS });

  setup(() => {
    memento = new FakeMemento();
    secrets = new FakeSecrets();
    service = createFakeSettings(memento, secrets);
    events = [];
    service.onDidChange((event) => events.push(event));
  });
  teardown(() => service.dispose());

  const failure = async (promise: Promise<unknown>, code: string, pattern?: RegExp): Promise<void> => {
    await assert.rejects(promise, (error: unknown) => {
      assert.ok(error instanceof BridgeFailure);
      assert.strictEqual(error.code, code);
      if (pattern) {
        assert.match(error.message, pattern);
      }
      return true;
    });
  };

  test('defaults everywhere, including ids named like Object.prototype members', async () => {
    assert.strictEqual(await service.get(entry, 'constructor'), 'c-default');
    assert.strictEqual(await service.get(entry, 'toString'), 't-default');
    assert.strictEqual(await service.get(entry, 'hasOwnProperty'), 1);
    assert.strictEqual(await service.get(entry, 'valueOf'), false);
    const all = await service.getAll(entry);
    assert.strictEqual(Object.getPrototypeOf(all), null);
    assert.deepStrictEqual(
      { ...all },
      { flag: true, count: 3, mode: 'fast', name: 'dflt', token: '', constructor: 'c-default', toString: 't-default', hasOwnProperty: 1, valueOf: false },
    );
    assert.strictEqual(memento.updates, 0);
  });

  test('set validates on the host', async () => {
    await failure(service.set(entry, 'nope', 1), 'not-found', /nope/);
    await failure(service.set(entry, 'toString2', 1), 'not-found');
    await failure(service.set(entry, 5, 1), 'invalid-params');
    await failure(service.set(entry, 'count', '4'), 'invalid-params', /"count".*number/);
    await failure(service.set(entry, 'count', NaN), 'invalid-params');
    await failure(service.set(entry, 'flag', 'yes'), 'invalid-params');
    await failure(service.set(entry, 'mode', 'medium'), 'invalid-params', /one of/);
    await failure(service.set(entry, 'name', 'x'.repeat(64 * 1024 + 1)), 'limit-exceeded');
    await failure(service.set(entry, 'token', 'x'.repeat(8 * 1024 + 1)), 'limit-exceeded');
    await failure(service.set(entry, 'name', undefined), 'invalid-params');
    assert.strictEqual(memento.updates, 0);
    assert.strictEqual(events.length, 0);
  });

  test('set stores, fires once with the origin, and is a no-op for the effective value', async () => {
    const origin = {};
    await service.set(entry, 'count', 9, origin);
    assert.strictEqual(await service.get(entry, 'count'), 9);
    assert.deepStrictEqual(events, [{ boardId: 'author/board', changes: [{ id: 'count', value: 9 }], origin }]);
    await service.set(entry, 'count', 9, origin);
    await service.set(entry, 'name', 'dflt'); // equals the default and nothing is stored: no-op
    assert.strictEqual(events.length, 1);
    assert.strictEqual(memento.updates, 1);
    // Setting the default after a custom value stores it explicitly.
    await service.set(entry, 'count', 3);
    assert.strictEqual(events.length, 2);
    assert.strictEqual((memento.get('persephoneBoards.settings.author/board') as Record<string, unknown>).count, 3);
  });

  test('a stored value that no longer fits reads as the default', async () => {
    memento.data.set('persephoneBoards.settings.author/board', { count: '5', mode: 'medium', name: 'ok' });
    assert.strictEqual(await service.get(entry, 'count'), 3);
    assert.strictEqual(await service.get(entry, 'mode'), 'fast');
    assert.strictEqual(await service.get(entry, 'name'), 'ok');
  });

  test('reset one and reset all fire with the defaults', async () => {
    await service.set(entry, 'count', 9);
    await service.set(entry, 'name', 'mine');
    await service.set(entry, 'token', 'hunter2');
    events.length = 0;
    await service.reset(entry, 'count');
    assert.deepStrictEqual(events.map((event) => event.changes), [[{ id: 'count', value: 3 }]]);
    await service.reset(entry, 'count'); // nothing to reset
    assert.strictEqual(events.length, 1);
    await service.reset(entry, undefined);
    assert.deepStrictEqual(events[1].changes.map((change) => change.id).sort(), ['name', 'token']);
    assert.strictEqual(await service.get(entry, 'name'), 'dflt');
    assert.strictEqual(await service.get(entry, 'token'), '');
    assert.strictEqual(secrets.data.size, 0);
    await failure(service.reset(entry, 'nope'), 'not-found');
  });

  test('list never carries a secret but reports secretIsSet; getAll carries it', async () => {
    await service.set(entry, 'token', 'hunter2');
    await service.set(entry, 'name', 'mine');
    const items = await service.list(entry);
    assert.ok(!JSON.stringify(items).includes('hunter2'));
    const token = items.find((item) => item.declaration.id === 'token');
    assert.deepStrictEqual({ value: token?.value, secretIsSet: token?.secretIsSet, isDefault: token?.isDefault }, { value: '', secretIsSet: true, isDefault: false });
    assert.strictEqual(items.find((item) => item.declaration.id === 'name')?.isDefault, false);
    assert.strictEqual(items.find((item) => item.declaration.id === 'flag')?.isDefault, true);
    assert.strictEqual((await service.getAll(entry)).token, 'hunter2');
    assert.strictEqual(await service.get(entry, 'token'), 'hunter2');
    assert.ok(!JSON.stringify([...memento.data.entries()]).includes('hunter2'));
  });

  test('an invalid or declaration-less entry has no settings', async () => {
    const none = makeBoardEntry('plain');
    assert.deepStrictEqual({ ...(await service.getAll(none)) }, {});
    await failure(service.get(none, 'x'), 'not-found');
    assert.deepStrictEqual(await service.list({ ...none, manifest: undefined }), []);
  });
});
