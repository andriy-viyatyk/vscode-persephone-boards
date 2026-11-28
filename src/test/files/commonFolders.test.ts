import * as assert from 'assert';
import { COMMON_FOLDERS, coerceDialogParams, commonFolderPath, resolveDefaultPath, type CommonFolderRoots } from '../../files/commonFolders';
import { rememberPromptText } from '../../files/rememberPrompt';

const roots: CommonFolderRoots = { home: '/home/me', tmp: '/tmp', userData: '/home/me/.config/Code/User', appData: '/home/me/.config/Code', appRoot: '/opt/code' };

suite('files commonFolders', () => {
  test('every CommonFolder maps to a path', () => {
    const paths = COMMON_FOLDERS.map((name) => commonFolderPath(name, roots, 'linux'));
    assert.ok(paths.every((path) => path.startsWith('/')), paths.join());
    assert.strictEqual(commonFolderPath('documents', roots, 'linux'), '/home/me/Documents');
    assert.strictEqual(commonFolderPath('exe', roots, 'linux'), '/opt/code');
    assert.strictEqual(commonFolderPath('userData', roots, 'linux'), roots.userData);
    assert.strictEqual(commonFolderPath('downloads', { ...roots, home: 'C:\\Users\\me' }, 'win32'), 'C:\\Users\\me\\Downloads');
  });

  test('precedence: explicit directory, remembered directory (bare name placed under it), location, raw value', () => {
    const base = { roots, platform: 'linux' as const };
    assert.strictEqual(resolveDefaultPath({ ...base, defaultPath: '/x/y.txt', remembered: '/r', location: 'home' }), '/x/y.txt');
    assert.strictEqual(resolveDefaultPath({ ...base, defaultPath: 'y.txt', remembered: '/r', location: 'home' }), '/r/y.txt');
    assert.strictEqual(resolveDefaultPath({ ...base, remembered: '/r' }), '/r');
    assert.strictEqual(resolveDefaultPath({ ...base, defaultPath: 'y.txt', location: 'downloads' }), '/home/me/Downloads/y.txt');
    assert.strictEqual(resolveDefaultPath({ ...base, defaultPath: 'y.txt' }), 'y.txt');
    assert.strictEqual(resolveDefaultPath({ ...base }), undefined);
  });

  test('params are coerced: wrong types ignored, leading dots stripped, unknown location dropped', () => {
    assert.deepStrictEqual(coerceDialogParams(5), {});
    assert.deepStrictEqual(coerceDialogParams([]), {});
    assert.deepStrictEqual(
      coerceDialogParams({
        title: 'T',
        defaultPath: 7,
        location: 'nowhere',
        multiSelections: true,
        filters: [{ name: 'Text', extensions: ['.txt', 'md', 3] }, { name: 5, extensions: [] }, null],
      }),
      { title: 'T', multiSelections: true, filters: [{ name: 'Text', extensions: ['txt', 'md'] }] },
    );
    assert.strictEqual(coerceDialogParams({ location: 'home' }).location, 'home');
  });

  test("remember prompt texts are Persephone's", () => {
    const folder = rememberPromptText({ kind: 'folder', boardName: 'B', path: '/p', boardFolder: '/b' });
    assert.deepStrictEqual(folder, { message: 'B wants to remember this folder for read and listing access:', detail: '/p\n\nBoard folder: /b', allow: 'Remember folder' });
    const file = rememberPromptText({ kind: 'file', boardName: 'B', path: '/p', boardFolder: '/b' });
    assert.deepStrictEqual(file, { message: 'B wants persistent access to one file.', detail: 'The board can read and change this file:\n/p\n\nBoard folder: /b', allow: 'Allow file access' });
  });
});
