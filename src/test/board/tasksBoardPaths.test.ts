// The path helpers of the Tasks board (.boards/tasks-board/tasks-model.js): the doc folder is a host path the user
// picked; the model only sees paths relative to it.
import * as assert from 'assert';
import * as path from 'node:path';

interface PathHelpers {
  joinPath(dir: string, rel: string): string;
  toRelative(base: string, path: string): string | null;
  normalizeSeparators(path: string): string;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const T = require(path.resolve(__dirname, '../../../.boards/tasks-board/tasks-model.js')) as PathHelpers;

suite('Tasks board path helpers', () => {
  test('joinPath keeps the separator style of the folder', () => {
    assert.strictEqual(T.joinPath('C:\\repo\\doc', 'tasks/US-1-x/README.md'), 'C:\\repo\\doc\\tasks\\US-1-x\\README.md');
    assert.strictEqual(T.joinPath('/repo/doc', 'tasks/US-1-x/README.md'), '/repo/doc/tasks/US-1-x/README.md');
    assert.strictEqual(T.joinPath('C:/repo/doc', 'epics/EPIC-1.md'), 'C:/repo/doc/epics/EPIC-1.md');
  });

  test('joinPath ignores a trailing separator and empty parts', () => {
    assert.strictEqual(T.joinPath('C:\\repo\\doc\\', 'tasks'), 'C:\\repo\\doc\\tasks');
    assert.strictEqual(T.joinPath('/repo/doc/', 'a//b'), '/repo/doc/a/b');
    assert.strictEqual(T.joinPath('/repo/doc', ''), '/repo/doc');
  });

  test('toRelative returns the part below the base with / separators, ignoring case', () => {
    assert.strictEqual(T.toRelative('C:\\Repo\\doc', 'c:\\repo\\DOC\\tasks\\US-1-x\\README.md'), 'tasks/US-1-x/README.md');
    assert.strictEqual(T.toRelative('/repo/doc', '/repo/doc/epics/EPIC-1.md'), 'epics/EPIC-1.md');
  });

  test('toRelative is null for a path outside the base, the base itself or a sibling that shares the prefix', () => {
    assert.strictEqual(T.toRelative('/repo/doc', '/repo/doc'), null);
    assert.strictEqual(T.toRelative('/repo/doc', '/repo/doc2/x.md'), null);
    assert.strictEqual(T.toRelative('/repo/doc', '/other/doc/x.md'), null);
  });

  test('normalizeSeparators uses / and drops a trailing separator', () => {
    assert.strictEqual(T.normalizeSeparators('C:\\repo\\doc\\'), 'C:/repo/doc');
    assert.strictEqual(T.normalizeSeparators('/repo/doc'), '/repo/doc');
  });
});
