import * as assert from 'assert';
import { MAX_RANGES, parseRange, parseRanges } from '../../agent/rangeArg';

suite('rangeArg', () => {
  test('a valid range', () => {
    assert.deepStrictEqual(parseRange([0, 1, 2, 3], 'range'), [0, 1, 2, 3]);
  });

  test('negative, float, wrong length and non-array are refused with an example', () => {
    for (const bad of [[0, 0, 0, -1], [0, 0, 0.5, 1], [0, 0, 1], [0, 0, 0, 0, 0], '0,0,0,1', null, ['0', 0, 0, 0]]) {
      assert.throws(() => parseRange(bad, 'range'), /"range" must be \[startLine.*Example: \[0, 0, 0, 10\]/, JSON.stringify(bad));
    }
  });

  test('parseRanges takes one range or an array of ranges', () => {
    assert.deepStrictEqual(parseRanges([0, 0, 0, 3], 'range'), [[0, 0, 0, 3]]);
    assert.deepStrictEqual(parseRanges([[0, 0, 0, 3], [2, 0, 2, 4]], 'range'), [[0, 0, 0, 3], [2, 0, 2, 4]]);
  });

  test('parseRanges refuses empty, too many and a bad element (named by index)', () => {
    assert.throws(() => parseRanges([], 'range'), /1 to 20 ranges/);
    assert.throws(() => parseRanges(Array.from({ length: MAX_RANGES + 1 }, () => [0, 0, 0, 1]), 'range'), /1 to 20 ranges/);
    assert.throws(() => parseRanges([[0, 0, 0, 1], [0, 0, -1, 1]], 'range'), /"range\[1\]"/);
    assert.throws(() => parseRanges('x', 'range'), /Example/);
  });

  test('the { "$range": [...] } form is accepted everywhere the plain array is', () => {
    assert.deepStrictEqual(parseRange({ $range: [1, 0, 2, 0] }, 'range'), [1, 0, 2, 0]);
    assert.deepStrictEqual(parseRanges({ $range: [1, 0, 2, 0] }, 'range'), [[1, 0, 2, 0]]);
    assert.deepStrictEqual(parseRanges([{ $range: [0, 0, 0, 1] }, [2, 0, 2, 1]], 'range'), [[0, 0, 0, 1], [2, 0, 2, 1]]);
    assert.throws(() => parseRange({ $range: [1, 0] }, 'range'), /\$range/);
    assert.throws(() => parseRange({ other: [1, 0, 2, 0] }, 'range'), /must be/);
  });
});
