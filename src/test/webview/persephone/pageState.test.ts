import * as assert from 'assert';
import { createWebviewPageState } from '../../../webview/persephone/pageStateStore';
import { createStorageApi, validatePageStateKey, validatePageStateValue } from '../../../webview/persephone/storage-api';
import { FakeState, makeDeps } from './helpers';

type PageState = {
  get(key: unknown): Promise<unknown>;
  set(key: unknown, value: unknown): Promise<void>;
  remove(key: unknown): Promise<void>;
};

const KEY_MESSAGE = 'Board page-state keys must be 1–32 ASCII characters matching [A-Za-z0-9][A-Za-z0-9._-]*.';

function setup() {
  const env = makeDeps();
  const api = createStorageApi(env.deps).api as { pageState: PageState };
  return { ...env, pageState: api.pageState };
}

suite('persephone pageState', () => {
  test('key regex: 1-32 ASCII, first alphanumeric, a trailing newline rejected', async () => {
    const { pageState, transport } = setup();
    for (const ok of ['a', 'A0', 'a.b_c-d', 'x'.repeat(32), 'constructor']) {
      await pageState.get(ok);
    }
    for (const bad of ['', '.a', '-a', 'a b', 'x'.repeat(33), 'a\n', 'é', 5, undefined]) {
      await assert.rejects(pageState.get(bad), (error: unknown) => error instanceof TypeError && error.message === KEY_MESSAGE, String(bad));
    }
    assert.strictEqual(transport.posted.length, 0, 'pageState never uses the bridge');
  });

  test('the message uses an en dash (U+2013), exactly', () => {
    assert.throws(() => validatePageStateKey('!'), (error: unknown) => error instanceof TypeError && error.message.includes('1–32 ASCII'));
  });

  test('value: non-string is a TypeError, 10 MiB UTF-8 is the boundary (a RangeError above)', async () => {
    const { pageState } = setup();
    await assert.rejects(pageState.set('k', 5), (error: unknown) => error instanceof TypeError && error.message === 'Board page-state values must be strings.');
    const limit = 10 * 1024 * 1024;
    await pageState.set('k', 'a'.repeat(limit));
    await assert.rejects(
      pageState.set('k', 'a'.repeat(limit + 1)),
      (error: unknown) => error instanceof RangeError && error.message === 'Board page-state values cannot exceed 10 MiB in UTF-8.',
    );
    // 3-byte characters count as bytes, not as characters.
    assert.throws(() => validatePageStateValue('€'.repeat(Math.floor(limit / 3) + 1)), RangeError);
    validatePageStateValue('€'.repeat(Math.floor(limit / 3)));
  });

  test('set/get/remove round trip; get of an absent key is undefined; remove of an absent key resolves', async () => {
    const { pageState } = setup();
    assert.strictEqual(await pageState.get('k'), undefined);
    await pageState.set('k', 'v');
    assert.strictEqual(await pageState.get('k'), 'v');
    await pageState.remove('k');
    assert.strictEqual(await pageState.get('k'), undefined);
    await pageState.remove('k');
  });

  test('get rejects a malformed (non-string) stored value', async () => {
    const { pageState, state } = setup();
    (state as FakeState).entries.set('k', 42);
    await assert.rejects(pageState.get('k'), { message: 'Malformed persephone.pageState.get() response.' });
  });
});

suite('persephone pageState over the webview state', () => {
  function webview(initial?: unknown) {
    let current: unknown = initial;
    const writes: unknown[] = [];
    const port = createWebviewPageState({
      getState: () => current,
      setState: (state) => {
        current = state;
        writes.push(state);
      },
    });
    return { port, writes, state: () => current };
  }

  test('writes merge into the root: boardKey and boardId survive', () => {
    const { port, state } = webview({ boardKey: 'k', boardId: 'b' });
    port.write('a', '1');
    port.write('b', '2');
    assert.deepStrictEqual(state(), { boardKey: 'k', boardId: 'b', pageState: { a: '1', b: '2' } });
    port.remove('a');
    assert.deepStrictEqual(state(), { boardKey: 'k', boardId: 'b', pageState: { b: '2' } });
  });

  test('mergeRoot keeps pageState (the bootstrap and the waiting page must never replace the state)', () => {
    const { port, state } = webview({ boardKey: 'old', pageState: { a: '1' } });
    port.mergeRoot({ boardKey: 'new', boardId: 'b' });
    assert.deepStrictEqual(state(), { boardKey: 'new', boardId: 'b', pageState: { a: '1' } });
  });

  test('an empty, null or foreign state is treated as an empty root', () => {
    for (const initial of [undefined, null, 'text', [1, 2]]) {
      const { port, state } = webview(initial);
      assert.strictEqual(port.read('a'), undefined);
      port.write('a', '1');
      assert.deepStrictEqual(state(), { pageState: { a: '1' } });
    }
  });

  test('read is own-property only; removing an absent key writes nothing', () => {
    const { port, writes } = webview({ pageState: { a: '1' } });
    assert.strictEqual(port.read('toString'), undefined);
    assert.strictEqual(port.read('a'), '1');
    port.remove('missing');
    assert.strictEqual(writes.length, 0);
  });
});
