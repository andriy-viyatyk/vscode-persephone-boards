import * as assert from 'assert';
import { requestFromFlags, normalizePermissions, type PrivilegedRequest } from '../../board/boardPermissions';
import { GrantStore, grantKeyFor, requestHash } from '../../permissions/grantStore';
import { FakeMemento } from '../helpers/fakeMemento';
import { makeBoardEntry } from '../helpers/testPermissions';

const requestOf = (raw: unknown): PrivilegedRequest => requestFromFlags(normalizePermissions(raw).flags);

suite('GrantStore', () => {
  let memento: FakeMemento;
  let store: GrantStore;
  setup(() => {
    memento = new FakeMemento();
    store = new GrantStore(memento);
  });

  test('set then get; the stored hash matches the request hash', async () => {
    const entry = makeBoardEntry('a/b', { execute: true });
    assert.strictEqual(store.get(entry), undefined);
    const request = requestOf({ execute: true });
    await store.set(entry, request);
    const grant = store.get(entry);
    assert.ok(grant);
    assert.strictEqual(grant.hash, requestHash(request));
    assert.strictEqual(grant.requested, 'exec');
  });

  test('a request without network keeps its pre-network hash; network changes the hash, and internet differs from full', () => {
    assert.strictEqual(requestHash(requestOf({ fileSystem: 'workspace', fileSystemWrite: true, execute: true })), '8c1873d4e361ed679e9d7f5ad4495e6b37e4f13d25f45828a43ab01428c14895');
    const base = requestHash(requestOf({ execute: true }));
    const internet = requestHash(requestOf({ execute: true, network: 'internet' }));
    const full = requestHash(requestOf({ execute: true, network: 'full' }));
    assert.strictEqual(new Set([base, internet, full]).size, 3);
  });

  test('a changed request has another hash', () => {
    assert.notStrictEqual(requestHash(requestOf({ execute: true })), requestHash(requestOf({ execute: true, fileSystem: 'workspace' })));
    assert.strictEqual(requestHash(requestOf({ execute: true })), requestHash(requestOf({ execute: true, themes: true })));
  });

  test('the key includes the folder: same id, other folder gives no grant', async () => {
    const original = makeBoardEntry('a/b', { execute: true }, { folder: '/one' });
    const lookalike = makeBoardEntry('a/b', { execute: true }, { folder: '/two' });
    await store.set(original, requestOf({ execute: true }));
    assert.ok(store.get(original));
    assert.strictEqual(store.get(lookalike), undefined);
    assert.notStrictEqual(grantKeyFor(original), grantKeyFor(lookalike));
  });

  test('clear and clearAll', async () => {
    const one = makeBoardEntry('one', { execute: true });
    const two = makeBoardEntry('two', { execute: true });
    await store.set(one, requestOf({ execute: true }));
    await store.set(two, requestOf({ execute: true }));
    assert.strictEqual(store.list().length, 2);
    await store.clear(one);
    assert.strictEqual(store.get(one), undefined);
    assert.ok(store.get(two));
    await store.clearAll();
    assert.deepStrictEqual(store.list(), []);
  });

  test('concurrent writes are serialized: none is lost', async () => {
    const entries = ['a', 'b', 'c', 'd'].map((id) => makeBoardEntry(id, { execute: true }));
    await Promise.all(entries.map((entry) => store.set(entry, requestOf({ execute: true }))));
    assert.deepStrictEqual(store.list().map((grant) => grant.boardId).sort(), ['a', 'b', 'c', 'd']);
  });

  test('a corrupt record reads as empty', () => {
    memento.data.set('persephoneBoards.grants', [1, 2, 3]);
    assert.deepStrictEqual(store.list(), []);
    memento.data.set('persephoneBoards.grants', { x: 'nope', y: { hash: 5 } });
    assert.deepStrictEqual(store.list(), []);
  });
});
