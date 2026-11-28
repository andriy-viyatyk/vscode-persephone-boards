import * as assert from 'assert';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { MAX_STATE_BYTES } from '../../bridge/jsonLimits';
import { BridgeFailure } from '../../bridge/protocol';
import { FakeMemento } from '../helpers/fakeMemento';

suite('BoardStateStore', () => {
  test('set/get/delete/keys round trip; null differs from absence', async () => {
    const store = new BoardStateStore(new FakeMemento());
    assert.deepStrictEqual(await store.get('b', 'k'), { found: false });
    await store.set('b', 'k', null);
    assert.deepStrictEqual(await store.get('b', 'k'), { found: true, value: null });
    await store.set('b', 'o', { a: [1] });
    assert.deepStrictEqual(await store.keys('b'), ['k', 'o']);
    assert.strictEqual(await store.delete('b', 'k'), true);
    assert.strictEqual(await store.delete('b', 'k'), false);
    assert.deepStrictEqual(await store.get('b', 'k'), { found: false });
  });

  test('keys() are sorted (Persephone: Object.keys().sort()), not in insertion order', async () => {
    const store = new BoardStateStore(new FakeMemento());
    for (const key of ['b', 'a', 'B', '10', '9', '']) {
      await store.set('b', key, 1);
    }
    assert.deepStrictEqual(await store.keys('b'), ['', '10', '9', 'B', 'a', 'b']);
  });

  test('the empty key is a normal key', async () => {
    const store = new BoardStateStore(new FakeMemento());
    await store.set('b', '', 'empty');
    assert.deepStrictEqual(await store.get('b', ''), { found: true, value: 'empty' });
    assert.strictEqual(await store.delete('b', ''), true);
  });

  test('boards are isolated by id', async () => {
    const store = new BoardStateStore(new FakeMemento());
    await store.set('one', 'k', 1);
    assert.deepStrictEqual(await store.get('two', 'k'), { found: false });
    assert.deepStrictEqual(await store.keys('two'), []);
  });

  test('state persists across store instances sharing a memento', async () => {
    const memento = new FakeMemento();
    await new BoardStateStore(memento).set('b', 'k', 'v');
    assert.deepStrictEqual(await new BoardStateStore(memento).get('b', 'k'), { found: true, value: 'v' });
  });

  test('concurrent writes to one board are serialized (no lost updates)', async () => {
    const store = new BoardStateStore(new FakeMemento());
    await Promise.all(Array.from({ length: 20 }, (_, i) => store.set('b', `k${i}`, i)));
    assert.strictEqual((await store.keys('b')).length, 20);
  });

  test('a read queued after a write sees the write', async () => {
    const store = new BoardStateStore(new FakeMemento());
    const write = store.set('b', 'k', 7);
    const read = store.get('b', 'k');
    await write;
    assert.deepStrictEqual(await read, { found: true, value: 7 });
  });

  test('invalid input stores nothing', async () => {
    const memento = new FakeMemento();
    const store = new BoardStateStore(memento);
    await assert.rejects(store.set('b', 'k', undefined), BridgeFailure);
    await assert.rejects(store.set('b', 'a'.repeat(257), 1), BridgeFailure);
    await assert.rejects(store.set('b', 'k', 'x'.repeat(MAX_STATE_BYTES)), (e: unknown) => e instanceof BridgeFailure && e.code === 'limit-exceeded');
    assert.strictEqual(memento.updates, 0);
    // A failed write does not poison the queue.
    await store.set('b', 'k', 1);
    assert.deepStrictEqual(await store.get('b', 'k'), { found: true, value: 1 });
  });

  test('the 1 MiB cap applies to the whole record, measured pretty-printed, with the Persephone message', async () => {
    const store = new BoardStateStore(new FakeMemento());
    await store.set('b', 'a', 'x'.repeat(MAX_STATE_BYTES / 2));
    await assert.rejects(
      store.set('b', 'b', 'x'.repeat(MAX_STATE_BYTES / 2)),
      (e: unknown) => e instanceof BridgeFailure && e.code === 'limit-exceeded' && e.message === 'Board storage exceeds the 1048576-byte limit.',
    );
    assert.deepStrictEqual(await store.keys('b'), ['a']);
  });

  test('the validation messages are Persephone', async () => {
    const store = new BoardStateStore(new FakeMemento());
    await assert.rejects(store.set('b', 5 as never, 1), (e: unknown) => e instanceof BridgeFailure && e.message === 'Board storage keys must be strings.');
    await assert.rejects(store.set('b', 'k', NaN), (e: unknown) => e instanceof BridgeFailure && e.message === 'Invalid board storage value: numbers must be finite.');
  });

  test('a corrupt stored value reads as empty', async () => {
    const memento = new FakeMemento();
    memento.data.set('persephoneBoards.state.b', 'garbage');
    const store = new BoardStateStore(memento);
    assert.deepStrictEqual(await store.keys('b'), []);
  });
});
