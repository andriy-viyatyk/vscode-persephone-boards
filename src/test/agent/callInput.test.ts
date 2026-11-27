import * as assert from 'assert';
import { parseCallInput } from '../../agent/callInput';

suite('callInput', () => {
  test('parseCallInput accepts empty and valid input', () => {
    assert.deepStrictEqual(parseCallInput(undefined), { path: '' });
    assert.deepStrictEqual(parseCallInput({}), { path: '' });
    assert.deepStrictEqual(parseCallInput({ path: 'a', args: [1], maxLength: 5, extra: true }), { path: 'a', args: [1], maxLength: 5 });
    assert.deepStrictEqual(parseCallInput({ path: 'a', value: null }), { path: 'a', value: null });
  });

  test('parseCallInput rejects bad shapes', () => {
    for (const bad of ['x', [], { path: 1 }, { args: 'a' }, { args: [], value: 1 }, { maxLength: 0 }, { maxLength: 1.5 }, { maxLength: '3' }]) {
      assert.ok('error' in parseCallInput(bad), JSON.stringify(bad));
    }
  });
});
