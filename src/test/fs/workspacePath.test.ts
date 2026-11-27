import * as assert from 'assert';
import { documentBoardPath } from '../../fs/workspacePath';

const folder = (name: string, path: string) => ({ name, uri: { scheme: 'file', authority: '', path } });
const file = (path: string, scheme = 'file') => ({ scheme, authority: '', path });

suite('documentBoardPath', () => {
  test('single root: relative to the folder', () => {
    assert.strictEqual(documentBoardPath(file('/ws/doc/active-work.md'), [folder('ws', '/ws')], 'linux'), 'doc/active-work.md');
  });

  test('multi-root: folder-name prefix; the deepest nested folder wins', () => {
    const folders = [folder('app', '/ws/app'), folder('lib', '/ws/app/lib')];
    assert.strictEqual(documentBoardPath(file('/ws/app/a.md'), folders, 'linux'), 'app/a.md');
    assert.strictEqual(documentBoardPath(file('/ws/app/lib/b.md'), folders, 'linux'), 'lib/b.md');
  });

  test('outside every folder, no folder, untitled scheme, the folder itself: absent', () => {
    assert.strictEqual(documentBoardPath(file('/elsewhere/a.md'), [folder('ws', '/ws')], 'linux'), undefined);
    assert.strictEqual(documentBoardPath(file('/ws2/a.md'), [folder('ws', '/ws')], 'linux'), undefined);
    assert.strictEqual(documentBoardPath(file('/ws/a.md'), [], 'linux'), undefined);
    assert.strictEqual(documentBoardPath(file('Untitled-1', 'untitled'), [folder('ws', '/ws')], 'linux'), undefined);
    assert.strictEqual(documentBoardPath(file('/ws'), [folder('ws', '/ws')], 'linux'), undefined);
  });

  test('case-insensitive on Windows only', () => {
    assert.strictEqual(documentBoardPath(file('/C:/WS/a.md'), [folder('ws', '/c:/ws')], 'win32'), 'a.md');
    assert.strictEqual(documentBoardPath(file('/WS/a.md'), [folder('ws', '/ws')], 'linux'), undefined);
  });
});
