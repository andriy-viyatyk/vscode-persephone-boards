import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { MAX_DOCUMENT_CHARS, assertDocumentText, minimalReplace, normalizeEol } from '../../bridge/documentText';

function apply(oldText: string, newText: string): string {
  const r = minimalReplace(oldText, newText);
  return oldText.slice(0, r.start) + r.text + oldText.slice(r.end);
}

suite('documentText', () => {
  test('normalizeEol handles CRLF, lone CR and mixed', () => {
    assert.strictEqual(normalizeEol('a\r\nb\rc\nd'), 'a\nb\nc\nd');
    assert.strictEqual(normalizeEol('\r\n\r\n'), '\n\n');
    assert.strictEqual(normalizeEol(''), '');
  });

  test('minimalReplace: equal, insert, delete, middle, whole, empty', () => {
    assert.deepStrictEqual(minimalReplace('abc', 'abc'), { start: 3, end: 3, text: '' });
    assert.deepStrictEqual(minimalReplace('ac', 'abc'), { start: 1, end: 1, text: 'b' });
    assert.deepStrictEqual(minimalReplace('abc', 'ac'), { start: 1, end: 2, text: '' });
    assert.deepStrictEqual(minimalReplace('axc', 'ayc'), { start: 1, end: 2, text: 'y' });
    assert.deepStrictEqual(minimalReplace('abc', 'xyz'), { start: 0, end: 3, text: 'xyz' });
    assert.deepStrictEqual(minimalReplace('', 'abc'), { start: 0, end: 0, text: 'abc' });
    assert.deepStrictEqual(minimalReplace('abc', ''), { start: 0, end: 3, text: '' });
    assert.deepStrictEqual(minimalReplace('aaa', 'aaaa'), { start: 3, end: 3, text: 'a' });
  });

  test('minimalReplace never splits a CRLF pair', () => {
    for (const [a, b] of [
      ['a\r\nb', 'a\nb'],
      ['a\nb', 'a\r\nb'],
      ['x\r\n\r\ny', 'x\r\ny'],
      ['a\r\n', 'a\r\r\n'],
    ]) {
      const r = minimalReplace(a, b);
      assert.strictEqual(apply(a, b), b);
      assert.ok(!(a[r.start - 1] === '\r' && a[r.start] === '\n'), `prefix split in ${JSON.stringify(a)}`);
      assert.ok(!(a[r.end - 1] === '\r' && a[r.end] === '\n'), `suffix split in ${JSON.stringify(a)}`);
    }
  });

  test('minimalReplace never splits a surrogate pair', () => {
    const a = 'x\u{1F600}y';
    const b = 'x\u{1F601}y';
    const r = minimalReplace(a, b);
    assert.strictEqual(apply(a, b), b);
    assert.deepStrictEqual([r.start, r.end], [1, 3]);
    assert.strictEqual(apply('\u{1F600}', '\u{1F680}'), '\u{1F680}');
  });

  test('assertDocumentText validates type and size', () => {
    assert.strictEqual(assertDocumentText('ok'), 'ok');
    for (const bad of [undefined, null, 5, [], { text: 5 }]) {
      assert.throws(() => assertDocumentText(bad), (e: unknown) => e instanceof BridgeFailure && e.code === 'invalid-params');
    }
    assert.throws(
      () => assertDocumentText('x'.repeat(MAX_DOCUMENT_CHARS + 1)),
      (e: unknown) => e instanceof BridgeFailure && e.code === 'limit-exceeded',
    );
  });
});
