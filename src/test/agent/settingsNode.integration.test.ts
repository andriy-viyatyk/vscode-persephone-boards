/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
// Real ports in the `main` launch (no folder open). Writes go to the test instance's own user
// settings; every test restores what it changed.
import * as assert from 'assert';
import * as vscode from 'vscode';
import { createSettingsNode } from '../../agent/nodes/settingsNode';
import { createVsCodeSettingsPort } from '../../agent/vscode/settingsPort';

suite('settingsNode (extension host)', () => {
  const node = () => createSettingsNode({ port: createVsCodeSettingsPort() });

  test('settings["editor.fontSize"] comes from the real catalog', async () => {
    const detail: any = await node().aiVision.index!('editor.fontSize');
    assert.strictEqual(detail.known, true);
    assert.strictEqual(detail.definition.type, 'number');
    assert.ok(typeof detail.definition.description === 'string');
    assert.strictEqual(detail.definition.extension, undefined);
    assert.strictEqual(typeof detail.value, 'number');
  });

  test('search finds it; unknown key answers didYouMean', async () => {
    const found: any = await node().search('font size');
    assert.strictEqual(found.catalog, 'schema');
    assert.ok(found.items.some((item: any) => item.key === 'editor.fontSize'));
    const unknown: any = await node().aiVision.index!('editor.fontSizee');
    assert.strictEqual(unknown.known, false);
    assert.ok(unknown.didYouMean.includes('editor.fontSize'));
  });

  test('update validates against the catalog', async () => {
    await assert.rejects(async () => node().update('editor.fontSize', 'abc'), /expected number/);
    assert.notStrictEqual(vscode.workspace.getConfiguration().get('editor.fontSize'), 'abc');
  });

  test('a machine-scoped setting lands in user settings and reset restores it', async () => {
    const key = 'persephoneBoards.boardFolders';
    const original = vscode.workspace.getConfiguration().inspect(key)?.globalValue;
    try {
      const out: any = await node().update(key, ['agent-test-folder']);
      assert.strictEqual(out.target, 'user');
      assert.ok(out.targetReason.includes('machine'), out.targetReason);
      assert.deepStrictEqual(out.effectiveValue, ['agent-test-folder']);
      const reset: any = await node().reset(key);
      assert.strictEqual(reset.removedDefined, true);
    } finally {
      await vscode.workspace.getConfiguration().update(key, original, vscode.ConfigurationTarget.Global);
    }
    assert.deepStrictEqual(vscode.workspace.getConfiguration().inspect(key)?.globalValue, original);
  });
});
