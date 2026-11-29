import * as assert from 'assert';
import { isBoardInstalled, type ListedBoard } from '../../board/boardInstallState';

const listed: ListedBoard[] = [
  { key: '/boards/a', id: 'me/a', status: 'ok' },
  { key: '/boards/broken', id: '/boards/broken', status: 'invalid' },
  { key: '/boards/nameless', id: '/boards/nameless', status: 'ok' },
];

suite('boardInstallState', () => {
  test('the same folder key is installed, valid or not', () => {
    assert.strictEqual(isBoardInstalled({ folderKey: '/boards/a' }, listed), true);
    assert.strictEqual(isBoardInstalled({ folderKey: '/boards/broken' }, listed), true);
  });

  test('an identity match with another folder counts as installed', () => {
    assert.strictEqual(isBoardInstalled({ folderKey: '/elsewhere/a-copy', identity: 'me/a' }, listed), true);
  });

  test('a different identity or no identity is not installed', () => {
    assert.strictEqual(isBoardInstalled({ folderKey: '/elsewhere/b', identity: 'me/b' }, listed), false);
    assert.strictEqual(isBoardInstalled({ folderKey: '/elsewhere/b' }, listed), false);
  });

  test('an invalid entry never matches by identity', () => {
    const entries: ListedBoard[] = [{ key: '/x', id: 'me/x', status: 'invalid' }];
    assert.strictEqual(isBoardInstalled({ folderKey: '/y', identity: 'me/x' }, entries), false);
  });

  test('an empty list installs nothing', () => {
    assert.strictEqual(isBoardInstalled({ folderKey: '/a', identity: 'me/a' }, []), false);
  });
});
