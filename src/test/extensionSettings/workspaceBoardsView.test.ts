import * as assert from 'assert';
import { describeWorkspaceEntries } from '../../extensionSettings/workspaceBoardsView';

const reasonOf = (value: string): string | undefined => describeWorkspaceEntries([value])[0].reason;

suite('workspace boards view', () => {
  test('valid entries keep their stored text and order', () => {
    assert.deepStrictEqual(describeWorkspaceEntries(['./x/', 'a\\b', 'tools']), [
      { value: './x/', valid: true },
      { value: 'a\\b', valid: true },
      { value: 'tools', valid: true },
    ]);
  });

  test('invalid entries carry the reason', () => {
    const absolute = 'Absolute paths are not allowed here. Use a path relative to the workspace folder.';
    assert.strictEqual(reasonOf(''), 'Empty entry.');
    assert.strictEqual(reasonOf('   '), 'Empty entry.');
    for (const value of ['/etc/x', 'C:\\x', 'C:/x', '\\\\srv\\share', '~/boards', '${userHome}/b']) {
      assert.strictEqual(reasonOf(value), absolute, value);
    }
    for (const value of ['..', '../x', 'a/../../b']) {
      assert.strictEqual(reasonOf(value), 'The path leaves the workspace folder.', value);
    }
  });

  test('a mixed list flags only the bad rows', () => {
    const rows = describeWorkspaceEntries(['ok', '../no', 'fine/too']);
    assert.deepStrictEqual(rows.map((row) => row.valid), [true, false, true]);
  });
});
