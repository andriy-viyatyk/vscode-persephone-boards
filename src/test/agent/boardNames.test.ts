import * as assert from 'assert';
import { isReservedWindowsName, validateBoardName } from '../../agent/boardNames';

suite('boardNames', () => {
  test('accepts ordinary names', () => {
    for (const name of ['a', 'todo-counter', 'My_Board.2', '9lives', 'a'.repeat(64)]) {
      assert.strictEqual(validateBoardName(name), name);
    }
  });

  test('rejects every bad shape with the example message', () => {
    for (const name of ['', 'a'.repeat(65), '..', '.', 'a/b', 'a\\b', 'a b', '-lead', '_lead', '.hidden', 'trailing.', 'é', 42, undefined, null]) {
      assert.throws(() => validateBoardName(name), /"name" must be 1-64 letters, digits/, String(name));
    }
  });

  test('rejects Windows device names with or without an extension', () => {
    for (const name of ['con', 'NUL', 'nul.txt', 'Com1', 'lpt9.x', 'AUX', 'prn']) {
      assert.throws(() => validateBoardName(name), /reserved Windows device name/, name);
    }
    assert.strictEqual(validateBoardName('console'), 'console');
    assert.strictEqual(validateBoardName('com10'), 'com10');
    assert.strictEqual(isReservedWindowsName('com0'), false);
  });
});
