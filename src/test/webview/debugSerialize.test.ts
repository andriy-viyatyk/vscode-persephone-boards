import * as assert from 'assert';
import { describeError, formatArgs } from '../../webview/debugSerialize';

suite('debugSerialize', () => {
  test('top-level strings are raw and joined by a space; nested strings are quoted', () => {
    assert.strictEqual(formatArgs(['a', 'b c', 1]), 'a b c 1');
    assert.strictEqual(formatArgs([{ s: 'x"y' }]), '{ s: "x\\"y" }');
    assert.ok(formatArgs([{ s: 'z'.repeat(500) }]).length < 260);
  });

  test('primitives', () => {
    assert.strictEqual(formatArgs([NaN, -0, Infinity, 5n, Symbol('d'), undefined, null, true]), 'NaN -0 Infinity 5n Symbol(d) undefined null true');
  });

  test('functions print their name, never the source', () => {
    function named(): number {
      return 1;
    }
    assert.strictEqual(formatArgs([named, (() => () => 1)()]), '[Function named] [Function (anonymous)]');
    assert.ok(!formatArgs([named]).includes('return'));
  });

  test('errors: name, message, stack and cause up to depth 2', () => {
    const error = new Error('outer', { cause: new Error('inner', { cause: new Error('deep', { cause: new Error('too-deep') }) }) });
    const text = formatArgs([error]);
    assert.ok(text.startsWith('Error: outer'));
    assert.ok(text.includes('Caused by: Error: inner'));
    assert.ok(text.includes('Caused by: Error: deep'));
    assert.ok(!text.includes('too-deep'));
    const described = describeError(new TypeError('bad'));
    assert.strictEqual(described.text, 'TypeError: bad');
    assert.ok(described.stack?.includes('bad'));
    assert.deepStrictEqual(describeError('plain'), { text: 'plain' });
  });

  test('DOM-like nodes', () => {
    assert.strictEqual(formatArgs([{ nodeType: 1, tagName: 'DIV', id: 'x', className: 'a b' }]), '<div id="x" class="a b">');
    assert.strictEqual(formatArgs([{ nodeType: 1, tagName: 'SPAN', id: '', className: '' }]), '<span>');
    assert.strictEqual(formatArgs([{ nodeType: 3 }, { nodeType: 9 }, { nodeType: 8 }]), '#text #document #comment');
  });

  test('Date, RegExp, Map, Set, arrays', () => {
    assert.strictEqual(formatArgs([new Date(0), new Date(NaN), /a+/g]), '1970-01-01T00:00:00.000Z Invalid Date /a+/g');
    assert.strictEqual(formatArgs([new Map([['k', 1]]), new Set([1, 2])]), 'Map(1) {"k" => 1} Set(2) {1, 2}');
    assert.strictEqual(formatArgs([[1, 'a']]), '[1, "a"]');
    const long = formatArgs([Array.from({ length: 10000 }, (_, i) => i)]);
    assert.ok(long.endsWith('... +9980 more]'));
    assert.ok(formatArgs([new Set(Array.from({ length: 50 }, (_, i) => i))]).includes('... +30 more'));
  });

  test('objects: class prefix, depth, key cap, cycles, getters', () => {
    class Foo {
      a = 1;
    }
    assert.strictEqual(formatArgs([new Foo()]), 'Foo { a: 1 }');
    assert.strictEqual(formatArgs([Object.create(null)]), '[Object: null prototype] {}');
    assert.strictEqual(formatArgs([{ a: { b: { c: { d: 1 } } } }]), '{ a: { b: { c: [Object] } } }');
    const keys = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i]));
    assert.ok(formatArgs([keys]).endsWith('... +10 more }'));
    const cyclic: Record<string, unknown> = { name: 'loop' };
    cyclic.self = cyclic;
    assert.strictEqual(formatArgs([cyclic]), '{ name: "loop", self: [Circular] }');
    let invoked = false;
    const withGetter = {
      get lazy(): number {
        invoked = true;
        return 1;
      },
    };
    assert.strictEqual(formatArgs([withGetter]), '{ lazy: [Getter] }');
    assert.strictEqual(invoked, false);
  });

  test('hostile values never throw', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    assert.strictEqual(formatArgs([revoked.proxy]), '[Unserializable]');
    assert.strictEqual(formatArgs([{ inner: revoked.proxy }]), '{ inner: [Unserializable] }');
    const throwing = new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error('no keys');
        },
      },
    );
    assert.strictEqual(formatArgs([throwing]), '[Unserializable]');
    assert.strictEqual(describeError(revoked.proxy).text, '[Unserializable]');
  });

  test('size caps', () => {
    const text = formatArgs(['x'.repeat(1_000_000)]);
    assert.ok(text.length < 4100);
    assert.ok(text.endsWith('chars)'));
  });
});
