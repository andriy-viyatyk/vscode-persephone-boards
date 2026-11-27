import * as assert from 'assert';
import {
  matchesBoardMaskParts,
  matchesContentMasks,
  matchesFileMask,
  isEditableMask,
  matchesFolderMask,
  normalizeContentMasks,
  normalizeFileMasks,
  normalizeFolderMasks,
} from '../../board/fileMask';

suite('fileMask', () => {
  test('bare extension forms normalize to *.drawio', () => {
    assert.deepStrictEqual(normalizeFileMasks(['drawio']), ['*.drawio']);
    assert.deepStrictEqual(normalizeFileMasks(['.DRAWIO']), ['*.drawio']);
    assert.deepStrictEqual(normalizeFileMasks(['*.drawio']), ['*.drawio']);
    assert.deepStrictEqual(normalizeFileMasks(['drawio', '.DRAWIO', '*.drawio']), ['*.drawio']);
  });

  test('a mask with a dot and no wildcard stays exact (lowercased)', () => {
    assert.deepStrictEqual(normalizeFileMasks(['DASHBOARD.md']), ['dashboard.md']);
    assert.ok(matchesFileMask('Dashboard.MD', 'dashboard.md'));
    assert.ok(!matchesFileMask('my-dashboard.md', 'dashboard.md'));
  });

  test('extensionless names are coerced (Persephone quirk)', () => {
    assert.deepStrictEqual(normalizeFileMasks(['Makefile']), ['*.makefile']);
  });

  test('non-string and empty entries are dropped; non-array gives []', () => {
    assert.deepStrictEqual(normalizeFileMasks(['', '  ', 5, null, '*.a']), ['*.a']);
    assert.deepStrictEqual(normalizeFileMasks('x'), []);
  });

  test('file masks match basenames whole-name and case-insensitively', () => {
    assert.ok(matchesFileMask('plan.TODO.json', '*.todo.json'));
    assert.ok(!matchesFileMask('plan.todo.json.bak', '*.todo.json'));
    assert.ok(matchesFileMask('a1.txt', 'a?.txt'));
  });

  test('folder mask */tasks matches .../dev/tasks and not .../tasks/x', () => {
    const [mask] = normalizeFolderMasks(['*/tasks/']);
    assert.strictEqual(mask, '*/tasks');
    assert.ok(matchesFolderMask('C:\\proj\\dev\\tasks', mask));
    assert.ok(matchesFolderMask('/proj/dev/tasks/', mask));
    assert.ok(!matchesFolderMask('/proj/tasks/x', mask));
  });

  test('folder mask ** crosses separators, * does not', () => {
    assert.ok(matchesFolderMask('/a/b/c/docs', '**/docs'));
    assert.ok(!matchesFolderMask('/a/b/c/docs', 'a/*/docs'));
    assert.ok(matchesFolderMask('/x/a/b/docs', 'a/*/docs'));
  });

  test('folder masks strip ./ and leading slashes', () => {
    assert.deepStrictEqual(normalizeFolderMasks(['./Docs\\Api', '/x']), ['docs/api', 'x']);
  });

  test('claim rule: folder gate is skipped when only a file name is known', () => {
    const files = ['*.md'];
    const folders = ['*/tasks'];
    assert.ok(matchesBoardMaskParts('a.md', undefined, files, folders));
    assert.ok(matchesBoardMaskParts('a.md', '/p/dev/tasks', files, folders));
    assert.ok(!matchesBoardMaskParts('a.md', '/p/other', files, folders));
    assert.ok(!matchesBoardMaskParts('a.txt', '/p/dev/tasks', files, folders));
    assert.ok(matchesBoardMaskParts('a.md', '/p/other', files, []));
  });

  test('content masks drop uncompilable, overlong and duplicate entries', () => {
    const result = normalizeContentMasks(['^abc', '(', ' ^abc ', 'x'.repeat(501), 7]);
    assert.deepStrictEqual(result, ['^abc']);
  });

  test('content masks match case-insensitively in the first 64 KiB only', () => {
    assert.ok(matchesContentMasks('Hello World', ['hello']));
    assert.ok(!matchesContentMasks('', ['hello']));
    assert.ok(!matchesContentMasks('x'.repeat(70 * 1024) + 'needle', ['needle']));
  });

  test('isEditableMask accepts only masks both matchers read the same way', () => {
    for (const mask of ['*.todo', '*.t?do', 'readme.md']) {
      assert.strictEqual(isEditableMask(mask), true, mask);
    }
    for (const mask of ['*.{a,b}', '*.[ch]', 'docs/*.md', '**/*.md', '!x', '']) {
      assert.strictEqual(isEditableMask(mask), false, mask);
    }
  });
});
