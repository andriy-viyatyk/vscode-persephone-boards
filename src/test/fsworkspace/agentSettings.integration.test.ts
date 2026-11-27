/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
// The `fsworkspace` launch has a folder open: an unscoped `settings.update` goes to the workspace layer.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createSettingsNode } from '../../agent/nodes/settingsNode';
import { createVsCodeSettingsPort } from '../../agent/vscode/settingsPort';

suite('settingsNode with a folder open (extension host)', () => {
  test('update with no target goes to workspace, reports the file, and reset cleans up', async () => {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    assert.ok(folder, 'the fsworkspace launch opens a folder');
    const vscodeDir = path.join(folder, '.vscode');
    const existedBefore = fs.existsSync(vscodeDir);
    const node = createSettingsNode({ port: createVsCodeSettingsPort() });
    try {
      const out: any = await node.update('persephoneBoards.editorAssociations', { '*.agenttest': 'a/b' });
      assert.strictEqual(out.target, 'workspace');
      assert.strictEqual(out.targetReason, 'a folder is open');
      assert.strictEqual(path.normalize(out.file), path.join(vscodeDir, 'settings.json'));
      assert.deepStrictEqual(out.effectiveValue, { '*.agenttest': 'a/b' });
      const reset: any = await node.reset('persephoneBoards.editorAssociations');
      assert.strictEqual(reset.removedDefined, true);
      assert.strictEqual(vscode.workspace.getConfiguration().inspect('persephoneBoards.editorAssociations')?.workspaceValue, undefined);
    } finally {
      await vscode.workspace.getConfiguration().update('persephoneBoards.editorAssociations', undefined, vscode.ConfigurationTarget.Workspace);
      if (!existedBefore) {
        fs.rmSync(vscodeDir, { recursive: true, force: true });
      }
    }
  });
});
