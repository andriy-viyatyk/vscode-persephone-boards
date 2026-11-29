import * as assert from 'assert';
import * as path from 'path';
import { addBoardFolder, findOwnFolderEntry, removeBoardFolder } from '../../extensionSettings/boardFoldersSettings';

const HOME = path.resolve('/home/me');
const abs = (name: string): string => path.resolve('/data', name);

suite('boardFoldersSettings', () => {
  test('add appends a trimmed absolute path', () => {
    assert.deepStrictEqual(addBoardFolder([], `  ${abs('boards')}  `, HOME), [abs('boards')]);
    assert.deepStrictEqual(addBoardFolder([abs('a')], abs('b'), HOME), [abs('a'), abs('b')]);
  });

  test('a relative or blank path is refused', () => {
    assert.strictEqual(addBoardFolder([], 'boards', HOME), undefined);
    assert.strictEqual(addBoardFolder([], '   ', HOME), undefined);
  });

  test('duplicates are found after expanding ~ and ${userHome}', () => {
    const expanded = path.join(HOME, 'boards');
    assert.strictEqual(addBoardFolder(['~/boards'], expanded, HOME), undefined);
    assert.strictEqual(addBoardFolder(['${userHome}/boards'], expanded, HOME), undefined);
    assert.strictEqual(addBoardFolder([expanded], '~/boards', HOME)?.length, undefined);
    assert.deepStrictEqual(addBoardFolder([abs('a')], `${abs('a')}${path.sep}`, HOME), undefined);
  });

  test('remove matches the stored entry exactly; an empty list becomes undefined', () => {
    assert.deepStrictEqual(removeBoardFolder(['~/a', '~/b'], '~/a'), ['~/b']);
    assert.strictEqual(removeBoardFolder(['~/a'], '~/a'), undefined);
    assert.deepStrictEqual(removeBoardFolder(['~/a'], '/other'), ['~/a']);
  });
});

suite('findOwnFolderEntry', () => {
  test('returns the exact stored string, including ~ and ${userHome} entries and trailing separators', () => {
    const expanded = path.join(HOME, 'boards');
    assert.strictEqual(findOwnFolderEntry(['~/boards'], expanded, HOME), '~/boards');
    assert.strictEqual(findOwnFolderEntry(['${userHome}/boards'], expanded, HOME), '${userHome}/boards');
    assert.strictEqual(findOwnFolderEntry([`${abs('a')}${path.sep}`], abs('a'), HOME), `${abs('a')}${path.sep}`);
  });

  test('undefined when not listed or the folder is not absolute', () => {
    assert.strictEqual(findOwnFolderEntry([abs('a')], abs('b'), HOME), undefined);
    assert.strictEqual(findOwnFolderEntry([abs('a')], 'relative', HOME), undefined);
  });
});
