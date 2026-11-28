import * as assert from 'assert';
import { BoardSettingsStore, ownStoredValue } from '../../settings/boardSettingsStore';
import { FakeMemento } from '../helpers/fakeMemento';
import { makeBoardEntry } from '../helpers/testPermissions';

suite('BoardSettingsStore', () => {
  let memento: FakeMemento;
  let store: BoardSettingsStore;
  const entry = makeBoardEntry('author/board', {}, { folder: '/boards/one' });
  const clone = makeBoardEntry('author/board', {}, { folder: '/boards/clone' });

  setup(() => {
    memento = new FakeMemento();
    store = new BoardSettingsStore(memento);
  });

  test('nothing is written until a value is set; reads of inherited names find nothing', async () => {
    const record = await store.readRecord(entry);
    assert.deepStrictEqual(record, {});
    assert.strictEqual(memento.updates, 0);
    for (const name of ['constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      assert.strictEqual(ownStoredValue(record, name), undefined, name);
    }
  });

  test('set then read; reset removes the key; values are keyed by board id only', async () => {
    assert.deepStrictEqual(await store.writeValue(entry, 'a', 5), { written: true, previous: undefined });
    assert.deepStrictEqual(await store.writeValue(entry, 'b', 'x'), { written: true, previous: undefined });
    assert.deepStrictEqual(await store.readRecord(entry), { a: 5, b: 'x' });
    assert.deepStrictEqual(await store.readRecord(clone), { a: 5, b: 'x' });
    assert.strictEqual(await store.deleteValue(entry, 'a'), 5);
    assert.strictEqual(await store.deleteValue(entry, 'a'), undefined);
    assert.deepStrictEqual(await store.clearRecord(entry), { b: 'x' });
    assert.strictEqual(memento.get('persephoneBoards.settings.author/board'), undefined);
  });

  test('skipIf decides inside the queue and writes nothing', async () => {
    await store.writeValue(entry, 'a', 1);
    const updates = memento.updates;
    assert.deepStrictEqual(await store.writeValue(entry, 'a', 1, (previous) => previous === 1), { written: false, previous: 1 });
    assert.strictEqual(memento.updates, updates);
  });

  test('concurrent sets are serialized', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => store.writeValue(entry, `k${i}`, i)));
    assert.strictEqual(Object.keys(await store.readRecord(entry)).length, 10);
  });

  test('a stored value without a declaration is kept', async () => {
    await store.writeValue(entry, 'gone', 'v');
    await store.writeValue(entry, 'other', 'w');
    assert.strictEqual((await store.readRecord(entry)).gone, 'v');
  });
});
