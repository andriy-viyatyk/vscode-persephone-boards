import * as assert from 'assert';
import { comparePathKey, isPathInside, normalizeWindowsComponents, resolveExistingOrNewTarget, validateRequestedPath } from '../../files/pathRules';

const DENIED = 'permission-denied: "fileSystem" is not enabled in board-manifest.json';

function fakeProbe(existing: string[]) {
  return {
    realpath: async (path: string): Promise<string> => {
      if (existing.includes(path)) {
        return path;
      }
      throw Object.assign(new Error(`ENOENT: no such file or directory, lstat '${path}'`), { code: 'ENOENT' });
    },
  };
}

suite('files pathRules', () => {
  test('blank and non-string paths are a plain error', () => {
    for (const value of ['', '   ', undefined, null, 5]) {
      assert.throws(() => validateRequestedPath(value), (error: Error) => error.message === 'A file path is required' && !('code' in error));
    }
  });

  test('device prefixes, a bad drive designator and a later colon are the denial', () => {
    for (const value of ['\\\\?\\C:\\x', '//?/C:/x', '\\\\.\\pipe\\x', 'C:foo', 'a/b:stream', 'C:\\x:ads']) {
      assert.throws(() => validateRequestedPath(value), (error: Error) => error.message === DENIED, value);
    }
    assert.doesNotThrow(() => validateRequestedPath('C:\\x\\y.txt'));
    assert.doesNotThrow(() => validateRequestedPath('rel/y.txt'));
  });

  test('Windows trailing dots and spaces are removed from components', () => {
    assert.strictEqual(normalizeWindowsComponents('C:\\a. \\b ..\\c.txt '), 'C:\\a\\b\\c.txt');
    assert.strictEqual(normalizeWindowsComponents('C:/a/../b'), 'C:\\a\\..\\b');
  });

  test('comparison keys fold case on win32 and darwin only; containment is on a separator boundary', () => {
    assert.strictEqual(comparePathKey('C:\\Foo\\Bar', 'win32'), 'c:\\foo\\bar');
    assert.strictEqual(comparePathKey('/Foo/Bar', 'linux'), '/Foo/Bar');
    assert.ok(isPathInside('C:\\ws', 'c:\\WS\\a', 'win32'));
    assert.ok(!isPathInside('C:\\ws', 'C:\\ws2', 'win32'));
    assert.ok(!isPathInside('/Ws', '/ws/a', 'linux'));
  });

  test('a write walks up to the nearest existing ancestor; a read of a missing path fails with ENOENT', async () => {
    const probe = fakeProbe(['/board', '/board/sub']);
    assert.strictEqual(await resolveExistingOrNewTarget('/board/sub/new/deep/a.txt', 'write', probe, 'linux'), '/board/sub/new/deep/a.txt');
    await assert.rejects(resolveExistingOrNewTarget('/board/sub/new', 'read', probe, 'linux'), (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
    await assert.rejects(resolveExistingOrNewTarget('/nowhere/a', 'write', fakeProbe([]), 'linux'), (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
  });
});
