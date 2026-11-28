import * as assert from 'assert';
import { createHash } from 'node:crypto';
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
    assert.strictEqual(grant.requested, 'v2|exec');
    assert.strictEqual(grant.words, 'Run programs and scripts on this computer.');
    assert.deepStrictEqual([grant.folderGrants, grant.fileGrants], [[], []]);
  });

  test('every pre-v2 hash is invalid once; network changes the hash, and internet differs from full', () => {
    // The old key of the same request ("fs=workspace;write;exec") and of a read-only full grant ("fs=full") never match a v2 key.
    for (const old of ['fs=workspace;write;exec', 'fs=full', 'exec', 'fs=full;exec', 'net=internet']) {
      assert.notStrictEqual(createHash('sha256').update(old).digest('hex'), requestHash(requestOf({ execute: true })));
    }
    assert.notStrictEqual(requestHash(requestOf({ fileSystem: 'full' })), createHash('sha256').update('fs=full').digest('hex'));
    assert.notStrictEqual(requestHash(requestOf({ execute: true })), createHash('sha256').update('exec').digest('hex'));
    const base = requestHash(requestOf({ execute: true }));
    const internet = requestHash(requestOf({ execute: true, network: 'internet' }));
    const full = requestHash(requestOf({ execute: true, network: 'full' }));
    assert.strictEqual(new Set([base, internet, full]).size, 3);
  });

  test('a changed request has another hash', () => {
    assert.notStrictEqual(requestHash(requestOf({ execute: true })), requestHash(requestOf({ execute: true, fileSystem: 'full' })));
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

  test('path grants: stored on an existing record, read back, survive re-granting, dropped by clear', async () => {
    const entry = makeBoardEntry('a', { fileSystem: 'board' });
    const request = requestOf({ fileSystem: 'board' });
    assert.strictEqual(await store.addFolderGrant(entry, '/f'), false, 'no record: nothing is stored');
    assert.strictEqual(await store.addFileGrant(entry, '/f/x.txt'), false);
    assert.strictEqual(store.get(entry), undefined);
    await store.set(entry, request);
    assert.strictEqual(await store.addFolderGrant(entry, '/f'), true);
    assert.strictEqual(await store.addFolderGrant(entry, '/f'), true, 'a duplicate is accepted without a second entry');
    assert.strictEqual(await store.addFolderGrant(entry, '/g'), true);
    assert.strictEqual(await store.addFileGrant(entry, '/f/x.txt'), true);
    assert.deepStrictEqual(store.pathGrants(entry), { folders: ['/f', '/g'], files: ['/f/x.txt'] });
    // the user's own picks are not part of the manifest request: a re-grant keeps them
    await store.set(entry, request);
    assert.deepStrictEqual(store.pathGrants(entry), { folders: ['/f', '/g'], files: ['/f/x.txt'] });
    await store.removeFolderGrant(entry, '/f');
    await store.removeFileGrant(entry, '/f/x.txt');
    assert.deepStrictEqual(store.pathGrants(entry), { folders: ['/g'], files: [] });
    await store.clear(entry);
    assert.deepStrictEqual(store.pathGrants(entry), { folders: [], files: [] });
    await store.set(entry, request);
    assert.deepStrictEqual(store.pathGrants(entry), { folders: [], files: [] });
    await store.addFileGrant(entry, '/k');
    await store.clearAll();
    assert.deepStrictEqual(store.pathGrants(entry), { folders: [], files: [] });
  });

  test('path grants are capped at 200 each; records written before this task read as empty lists', async () => {
    const entry = makeBoardEntry('a', { fileSystem: 'board' });
    await store.set(entry, requestOf({ fileSystem: 'board' }));
    for (let index = 0; index < 200; index++) {
      assert.strictEqual(await store.addFolderGrant(entry, `/f${index}`), true);
    }
    assert.strictEqual(await store.addFolderGrant(entry, '/one-too-many'), false);
    assert.strictEqual(store.pathGrants(entry).folders.length, 200);
    memento.data.set('persephoneBoards.grants', { [grantKeyFor(entry)]: { requested: 'fs=board', hash: 'old', grantedAt: '', boardId: 'a', folder: '/boards/a' } });
    const old = store.get(entry);
    assert.deepStrictEqual([old?.folderGrants, old?.fileGrants, old?.words], [[], [], '']);
  });

  test('a corrupt record reads as empty', () => {
    memento.data.set('persephoneBoards.grants', [1, 2, 3]);
    assert.deepStrictEqual(store.list(), []);
    memento.data.set('persephoneBoards.grants', { x: 'nope', y: { hash: 5 } });
    assert.deepStrictEqual(store.list(), []);
  });
});
