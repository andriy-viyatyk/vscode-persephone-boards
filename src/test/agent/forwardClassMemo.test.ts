import * as assert from 'assert';
import { ForwardClassMemo, MEMO_TTL_MS } from '../../agent/forwardClassMemo';

suite('forwardClassMemo', () => {
  test('the key is path plus args', () => {
    assert.notStrictEqual(ForwardClassMemo.key('a', [1]), ForwardClassMemo.key('a', [2]));
    assert.notStrictEqual(ForwardClassMemo.key('a', [1]), ForwardClassMemo.key('b', [1]));
    assert.strictEqual(ForwardClassMemo.key('a', undefined), ForwardClassMemo.key('a', undefined));
  });

  test('weakest wins within the TTL: read then method and method then read both give read', () => {
    let now = 1000;
    const memo = new ForwardClassMemo(() => now);
    memo.record('k1', 'read');
    memo.record('k1', 'method');
    assert.strictEqual(memo.lookup('k1'), 'read');
    memo.record('k2', 'method');
    assert.strictEqual(memo.lookup('k2'), 'method');
    memo.record('k2', 'read');
    assert.strictEqual(memo.lookup('k2'), 'read');
    assert.strictEqual(memo.lookup('unknown'), undefined);
    now += 1;
    assert.strictEqual(memo.lookup('k1'), 'read');
  });

  test('entries expire after the TTL', () => {
    let now = 0;
    const memo = new ForwardClassMemo(() => now);
    memo.record('k', 'read');
    now = MEMO_TTL_MS;
    assert.strictEqual(memo.lookup('k'), 'read');
    now = MEMO_TTL_MS + 1;
    assert.strictEqual(memo.lookup('k'), undefined);
    memo.record('k', 'method');
    assert.strictEqual(memo.lookup('k'), 'method');
  });

  test('the size is capped; the oldest entry goes first', () => {
    const memo = new ForwardClassMemo(() => 0, MEMO_TTL_MS, 3);
    for (const key of ['a', 'b', 'c', 'd']) {
      memo.record(key, 'read');
    }
    assert.strictEqual(memo.lookup('a'), undefined);
    assert.strictEqual(memo.lookup('b'), 'read');
    assert.strictEqual(memo.lookup('d'), 'read');
  });
});
