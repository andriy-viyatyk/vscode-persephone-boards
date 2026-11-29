import * as assert from 'assert';
import {
  addWorkspaceBoard,
  findWorkspaceEntry,
  normalizeWorkspaceEntry,
  relativeToFolder,
  removeWorkspaceBoard,
} from '../../extensionSettings/workspaceBoardsSettings';

suite('workspaceBoardsSettings', () => {
  test('normalize: relative paths become "/"-separated, "./" and trailing slashes vanish', () => {
    assert.strictEqual(normalizeWorkspaceEntry('tools/boards'), 'tools/boards');
    assert.strictEqual(normalizeWorkspaceEntry('./tools/boards/'), 'tools/boards');
    assert.strictEqual(normalizeWorkspaceEntry('tools\\boards'), 'tools/boards');
    assert.strictEqual(normalizeWorkspaceEntry('  a//b  '), 'a/b');
    assert.strictEqual(normalizeWorkspaceEntry('a/../b'), 'b');
  });

  test('normalize: the workspace folder itself is "."', () => {
    assert.strictEqual(normalizeWorkspaceEntry('.'), '.');
    assert.strictEqual(normalizeWorkspaceEntry('./'), '.');
    assert.strictEqual(normalizeWorkspaceEntry('a/..'), '.');
  });

  test('normalize: refuses blank, non-string, absolute, drive, UNC, home forms and escapes', () => {
    for (const bad of ['', '   ', '/etc', '\\x', 'C:\\x', 'C:/x', '//server/share', '~', '~/boards', '${userHome}/b', '..', '../x', 'a/../../x', '..\\x']) {
      assert.strictEqual(normalizeWorkspaceEntry(bad), undefined, `"${bad}" must be refused`);
    }
    assert.strictEqual(normalizeWorkspaceEntry(42), undefined);
    assert.strictEqual(normalizeWorkspaceEntry(undefined), undefined);
  });

  test('add appends the normalized entry; duplicates (case rules per platform) and refused values give undefined', () => {
    assert.deepStrictEqual(addWorkspaceBoard([], './tools/boards/', 'linux'), ['tools/boards']);
    assert.deepStrictEqual(addWorkspaceBoard(['a'], 'b', 'linux'), ['a', 'b']);
    assert.strictEqual(addWorkspaceBoard(['tools/boards'], 'tools\\boards\\', 'linux'), undefined);
    assert.strictEqual(addWorkspaceBoard(['Tools'], 'tools', 'win32'), undefined);
    assert.deepStrictEqual(addWorkspaceBoard(['Tools'], 'tools', 'linux'), ['Tools', 'tools']);
    assert.strictEqual(addWorkspaceBoard([], '../x', 'linux'), undefined);
  });

  test('remove matches the stored entry exactly; an empty list becomes undefined', () => {
    assert.deepStrictEqual(removeWorkspaceBoard(['a', 'b'], 'a'), ['b']);
    assert.strictEqual(removeWorkspaceBoard(['a'], 'a'), undefined);
    assert.deepStrictEqual(removeWorkspaceBoard(['a'], 'other'), ['a']);
  });

  test('findWorkspaceEntry returns the stored spelling', () => {
    assert.strictEqual(findWorkspaceEntry(['./tools/boards/', 'x'], 'tools/boards', 'linux'), './tools/boards/');
    assert.strictEqual(findWorkspaceEntry(['x'], 'y', 'linux'), undefined);
  });

  test('relativeToFolder: inside, the folder itself, outside, sibling with a common prefix', () => {
    assert.strictEqual(relativeToFolder('/work/proj', '/work/proj/tools/boards', 'linux'), 'tools/boards');
    assert.strictEqual(relativeToFolder('/work/proj', '/work/proj', 'linux'), '.');
    assert.strictEqual(relativeToFolder('/work/proj', '/work/other', 'linux'), undefined);
    assert.strictEqual(relativeToFolder('/work/proj', '/work/proj2/x', 'linux'), undefined);
    assert.strictEqual(relativeToFolder('C:\\Work\\Proj', 'c:\\work\\proj\\a\\b', 'win32'), 'a/b');
  });
});
