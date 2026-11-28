import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { BoardVarsStore, MAX_VARS_BYTES, VARS_SECRET_PREFIX, type SecretsPort } from '../../vars/boardVarsStore';

class FakeSecrets implements SecretsPort {
  readonly data = new Map<string, string>();
  failGet = false;
  failStore = false;
  stores = 0;
  async get(key: string): Promise<string | undefined> {
    if (this.failGet) {
      throw new Error('keychain locked');
    }
    return this.data.get(key);
  }
  async store(key: string, value: string): Promise<void> {
    if (this.failStore) {
      throw new Error('keychain locked');
    }
    this.stores++;
    await new Promise((resolve) => setTimeout(resolve, 2));
    this.data.set(key, value);
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
}

const unavailable = (error: unknown): boolean =>
  error instanceof BridgeFailure && error.boardCode === 'board-vars-unavailable' && error.code === 'io-error';

suite('BoardVarsStore', () => {
  test('set/get/list/delete round trip; a missing name is undefined; delete of a missing name resolves', async () => {
    const store = new BoardVarsStore(new FakeSecrets());
    assert.strictEqual(await store.get('a/b', 'token'), undefined);
    assert.deepStrictEqual(await store.list('a/b'), []);
    await store.set('a/b', 'token', 'secret');
    assert.strictEqual(await store.get('a/b', 'token'), 'secret');
    assert.deepStrictEqual(await store.list('a/b'), ['token']);
    await store.delete('a/b', 'token');
    assert.strictEqual(await store.get('a/b', 'token'), undefined);
    await store.delete('a/b', 'token');
  });

  test('one secret per namespace, named persephoneBoards.vars.<namespace>; boards are isolated', async () => {
    const secrets = new FakeSecrets();
    const store = new BoardVarsStore(secrets);
    await store.set('author/one', 'k', '1');
    await store.set('author/two', 'k', '2');
    assert.deepStrictEqual([...secrets.data.keys()].sort(), [`${VARS_SECRET_PREFIX}author/one`, `${VARS_SECRET_PREFIX}author/two`]);
    assert.strictEqual(await store.get('author/one', 'k'), '1');
    assert.strictEqual(await store.get('author/two', 'k'), '2');
    assert.deepStrictEqual(JSON.parse(secrets.data.get(`${VARS_SECRET_PREFIX}author/one`) ?? ''), { default: { k: '1' } });
  });

  test('profiles: env or "default"; an empty env is the default profile', async () => {
    const store = new BoardVarsStore(new FakeSecrets());
    await store.set('n', 'k', 'd');
    await store.set('n', 'k', 'p', 'prod');
    await store.set('n', 'only-prod', 'x', 'prod');
    assert.strictEqual(await store.get('n', 'k'), 'd');
    assert.strictEqual(await store.get('n', 'k', ''), 'd');
    assert.strictEqual(await store.get('n', 'k', 'prod'), 'p');
    assert.deepStrictEqual(await store.list('n'), ['k']);
    assert.deepStrictEqual(await store.list('n', 'prod'), ['k', 'only-prod']);
    assert.deepStrictEqual(await store.list('n', 'staging'), []);
  });

  test('list keeps insertion order, also after an update and a delete', async () => {
    const store = new BoardVarsStore(new FakeSecrets());
    for (const name of ['zeta', 'alpha', 'mid']) {
      await store.set('n', name, '1');
    }
    await store.set('n', 'alpha', '2');
    assert.deepStrictEqual(await store.list('n'), ['zeta', 'alpha', 'mid']);
    await store.delete('n', 'alpha');
    assert.deepStrictEqual(await store.list('n'), ['zeta', 'mid']);
  });

  test('names like __proto__ and constructor are ordinary names, never prototype access', async () => {
    const store = new BoardVarsStore(new FakeSecrets());
    assert.strictEqual(await store.get('n', 'constructor'), undefined);
    assert.strictEqual(await store.get('n', '__proto__'), undefined);
    assert.strictEqual(await store.get('n', 'toString', 'hasOwnProperty'), undefined);
    await store.set('n', '__proto__', 'p');
    await store.set('n', 'constructor', 'c');
    await store.set('n', 'x', 'v', '__proto__');
    assert.strictEqual(await store.get('n', '__proto__'), 'p');
    assert.strictEqual(await store.get('n', 'constructor'), 'c');
    assert.strictEqual(await store.get('n', 'x', '__proto__'), 'v');
    assert.deepStrictEqual(await store.list('n'), ['__proto__', 'constructor']);
    assert.strictEqual(({} as Record<string, unknown>).polluted, undefined);
    assert.strictEqual(await store.get('n', 'polluted'), undefined);
  });

  test('concurrent operations on one namespace are serialised (no lost updates)', async () => {
    const store = new BoardVarsStore(new FakeSecrets());
    await Promise.all(Array.from({ length: 15 }, (_, index) => store.set('n', `k${index}`, String(index))));
    assert.strictEqual((await store.list('n')).length, 15);
  });

  test('a read queued after a write sees it', async () => {
    const store = new BoardVarsStore(new FakeSecrets());
    const write = store.set('n', 'k', 'v');
    const read = store.get('n', 'k');
    await write;
    assert.strictEqual(await read, 'v');
  });

  test('an empty namespace removes its secret', async () => {
    const secrets = new FakeSecrets();
    const store = new BoardVarsStore(secrets);
    await store.set('n', 'k', 'v');
    await store.delete('n', 'k');
    assert.strictEqual(secrets.data.size, 0);
  });

  test('SecretStorage failures are coded board-vars-unavailable; a failed write does not poison the queue', async () => {
    const secrets = new FakeSecrets();
    const store = new BoardVarsStore(secrets);
    secrets.failGet = true;
    await assert.rejects(store.get('n', 'k'), unavailable);
    await assert.rejects(store.set('n', 'k', 'v'), unavailable);
    secrets.failGet = false;
    secrets.failStore = true;
    await assert.rejects(store.set('n', 'k', 'v'), (error: unknown) => unavailable(error) && (error as Error).message === 'Failed to save the board environment variables.');
    secrets.failStore = false;
    await store.set('n', 'k', 'v');
    assert.strictEqual(await store.get('n', 'k'), 'v');
  });

  test('a corrupt secret is unavailable and is never overwritten', async () => {
    const secrets = new FakeSecrets();
    const store = new BoardVarsStore(secrets);
    for (const corrupt of ['not json', '[1]', '{"default":[]}', '{"default":{"k":1}}']) {
      secrets.data.set(`${VARS_SECRET_PREFIX}n`, corrupt);
      await assert.rejects(store.get('n', 'k'), unavailable, corrupt);
      await assert.rejects(store.set('n', 'k', 'v'), unavailable, corrupt);
      assert.strictEqual(secrets.data.get(`${VARS_SECRET_PREFIX}n`), corrupt);
    }
    assert.strictEqual(secrets.stores, 0);
  });

  test('the 1 MiB cap applies to the namespace secret', async () => {
    const secrets = new FakeSecrets();
    const store = new BoardVarsStore(secrets);
    await store.set('n', 'a', 'x'.repeat(MAX_VARS_BYTES / 2));
    await assert.rejects(store.set('n', 'b', 'x'.repeat(MAX_VARS_BYTES / 2)), unavailable);
    assert.deepStrictEqual(await store.list('n'), ['a']);
  });
});
