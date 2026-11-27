import * as assert from 'assert';
import { BoardSettingsStore, ownStoredValue } from '../../settings/boardSettingsStore';
import { FakeSecrets } from '../helpers/fakeSettings';
import { FakeMemento } from '../helpers/fakeMemento';
import { makeBoardEntry } from '../helpers/testPermissions';

suite('BoardSettingsStore', () => {
  let memento: FakeMemento;
  let secrets: FakeSecrets;
  let store: BoardSettingsStore;
  const entry = makeBoardEntry('author/board', {}, { folder: '/boards/one' });
  const clone = makeBoardEntry('author/board', {}, { folder: '/boards/clone' });

  setup(() => {
    memento = new FakeMemento();
    secrets = new FakeSecrets();
    store = new BoardSettingsStore(memento, secrets);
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

  test('a secret is stored only in SecretStorage, under a place-bound key', async () => {
    await store.writeValue(entry, 'plain', 'visible');
    await store.writeSecret(entry, 'token', 'hunter2');
    assert.strictEqual(await store.getSecret(entry, 'token'), 'hunter2');
    assert.ok(!JSON.stringify([...memento.data.entries()]).includes('hunter2'));
    assert.ok(!JSON.stringify([...memento.data.entries()]).includes('token'));
    assert.deepStrictEqual([...secrets.data.values()], ['hunter2']);
    assert.notStrictEqual(store.secretKey(entry, 'token'), store.secretKey(clone, 'token'));
    assert.match(store.secretKey(entry, 'token'), /^persephoneBoards\.secret\.[0-9a-f]{16}\.token$/);
    assert.ok(!store.secretKey(entry, 'token').includes('author'));
    // Same id, other folder: cannot read it.
    assert.strictEqual(await store.getSecret(clone, 'token'), undefined);
  });

  test('secret skipIf, empty value deletes, delete returns the previous value', async () => {
    assert.deepStrictEqual(await store.writeSecret(entry, 't', 'a', (previous) => previous === 'a'), { written: true, previous: undefined });
    assert.deepStrictEqual(await store.writeSecret(entry, 't', 'a', (previous) => previous === 'a'), { written: false, previous: 'a' });
    assert.deepStrictEqual(await store.writeSecret(entry, 't', ''), { written: true, previous: 'a' });
    assert.strictEqual(secrets.data.size, 0);
    await store.writeSecret(entry, 't', 'b');
    assert.strictEqual(await store.deleteSecret(entry, 't'), 'b');
    assert.strictEqual(await store.deleteSecret(entry, 't'), undefined);
  });

  test('a stored value without a declaration is kept', async () => {
    await store.writeValue(entry, 'gone', 'v');
    await store.writeValue(entry, 'other', 'w');
    assert.strictEqual((await store.readRecord(entry)).gone, 'v');
  });
});
