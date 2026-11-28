import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import type { SettingsChangeEvent } from '../../settings/boardSettingsService';
import { createFakeSettings } from '../helpers/fakeSettings';
import { FakeMemento } from '../helpers/fakeMemento';
import { makeBoardEntry } from '../helpers/testPermissions';

const DECLARATIONS = [
  { id: 'flag', type: 'boolean', default: true },
  { id: 'count', type: 'number', default: 3 },
  { id: 'mode', type: 'enum', default: 'fast', options: ['fast', 'slow'] },
  { id: 'name', type: 'string', default: 'dflt' },
  { id: 'tags', type: 'string', format: 'multiselect', default: 'a', options: ['a', { value: 'b', label: 'Bee' }, 'c'] },
  { id: 'constructor', type: 'string', default: 'c-default' },
  { id: 'toString', type: 'string', default: 't-default' },
  { id: 'hasOwnProperty', type: 'number', default: 1 },
  { id: 'valueOf', type: 'boolean', default: false },
];

suite('BoardSettingsService', () => {
  let memento: FakeMemento;
  let events: SettingsChangeEvent[];
  let service: ReturnType<typeof createFakeSettings>;
  const entry = makeBoardEntry('author/board', {}, { settings: DECLARATIONS });

  setup(() => {
    memento = new FakeMemento();
    service = createFakeSettings(memento);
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
      { flag: true, count: 3, mode: 'fast', name: 'dflt', tags: 'a', constructor: 'c-default', toString: 't-default', hasOwnProperty: 1, valueOf: false },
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
    await failure(service.set(entry, 'tags', 'a,z'), 'invalid-params', /comma-separated list of/);
    await failure(service.set(entry, 'tags', 5), 'invalid-params');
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
    memento.data.set('persephoneBoards.settings.author/board', { count: '5', mode: 'medium', name: 'ok', tags: 'a,zzz' });
    assert.strictEqual(await service.get(entry, 'count'), 3);
    assert.strictEqual(await service.get(entry, 'mode'), 'fast');
    assert.strictEqual(await service.get(entry, 'tags'), 'a', 'a stored multiselect with an unknown token falls back to the default');
    assert.strictEqual(await service.get(entry, 'name'), 'ok');
  });

  test('reset one and reset all fire with the defaults', async () => {
    await service.set(entry, 'count', 9);
    await service.set(entry, 'name', 'mine');
    await service.set(entry, 'tags', 'b,c');
    events.length = 0;
    await service.reset(entry, 'count');
    assert.deepStrictEqual(events.map((event) => event.changes), [[{ id: 'count', value: 3 }]]);
    await service.reset(entry, 'count'); // nothing to reset
    assert.strictEqual(events.length, 1);
    await service.reset(entry, undefined);
    assert.deepStrictEqual(events[1].changes.map((change) => change.id).sort(), ['name', 'tags']);
    assert.strictEqual(await service.get(entry, 'name'), 'dflt');
    assert.strictEqual(await service.get(entry, 'tags'), 'a');
    await failure(service.reset(entry, 'nope'), 'not-found');
  });

  test('enum and multiselect values: stored, listed with isDefault, comma string', async () => {
    await service.set(entry, 'mode', 'slow');
    await service.set(entry, 'tags', 'b,c');
    await service.set(entry, 'name', 'mine');
    const items = await service.list(entry);
    assert.strictEqual(items.find((item) => item.declaration.id === 'mode')?.value, 'slow');
    assert.strictEqual(items.find((item) => item.declaration.id === 'tags')?.value, 'b,c');
    assert.strictEqual(items.find((item) => item.declaration.id === 'name')?.isDefault, false);
    assert.strictEqual(items.find((item) => item.declaration.id === 'flag')?.isDefault, true);
    assert.strictEqual((await service.getAll(entry)).tags, 'b,c');
    await service.set(entry, 'tags', '');
    assert.strictEqual(await service.get(entry, 'tags'), '', 'an empty multiselect is a valid selection of nothing');
  });

  test('an invalid or declaration-less entry has no settings', async () => {
    const none = makeBoardEntry('plain');
    assert.deepStrictEqual({ ...(await service.getAll(none)) }, {});
    await failure(service.get(none, 'x'), 'not-found');
    assert.deepStrictEqual(await service.list({ ...none, manifest: undefined }), []);
  });
});
