/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
// The `fsworkspace` launch has `test-fixtures/ws-open` open: `workspace` and the workspace side of `editors.read`.
// A symlink escape needs privileges on Windows, so it stays a `PathGuard` unit concern (already tested there).
import * as assert from 'assert';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createEditorsNode } from '../../agent/nodes/editorsNode';
import { createTabsNode } from '../../agent/nodes/tabsNode';
import { createWorkspaceNode } from '../../agent/nodes/workspaceNode';
import { createVsCodeEditorsPort } from '../../agent/vscode/editorsPort';
import { createVsCodeTabsPort } from '../../agent/vscode/tabsPort';
import { createVsCodeWorkspacePort } from '../../agent/vscode/workspacePort';

const workspace = () => createWorkspaceNode({ port: createVsCodeWorkspacePort() });
const editors = () => createEditorsNode({ port: createVsCodeEditorsPort() });
const tabs = () => createTabsNode({ port: createVsCodeTabsPort() });

async function closeEverything(): Promise<void> {
  for (let guard = 0; guard < 30 && vscode.window.tabGroups.all.some((group) => group.tabs.length > 0); guard++) {
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

suite('workspace and editors.read with a folder open (extension host)', () => {
  teardown(closeEverything);

  test('info describes the one open folder', () => {
    const info: any = workspace().info;
    assert.strictEqual(info.kind, 'folder');
    assert.strictEqual(info.trusted, true);
    assert.strictEqual(info.folders.length, 1);
    assert.strictEqual(info.folders[0].name, 'ws-open');
    assert.strictEqual(path.basename(info.folders[0].path), 'ws-open');
  });

  test('find: glob, sorted result, limit, exclude string, folder and null', async () => {
    const all: any = await workspace().find('**/*.md');
    assert.deepStrictEqual(all.items, ['readme.md', 'sub/nested.md']);
    assert.strictEqual(all.truncated, false);
    const limited: any = await workspace().find('**/*.md', { limit: 1 });
    assert.strictEqual(limited.items.length, 1);
    assert.strictEqual(limited.truncated, true);
    const excluded: any = await workspace().find('**/*.md', { exclude: 'sub/**' });
    assert.deepStrictEqual(excluded.items, ['readme.md']);
    const inFolder: any = await workspace().find('**/*.md', { folder: 'ws-open' });
    assert.deepStrictEqual(inFolder.items, ['readme.md', 'sub/nested.md']);
    const none: any = await workspace().find('**/*.md', { exclude: null });
    assert.deepStrictEqual(none.items, ['readme.md', 'sub/nested.md']);
  });

  test('read from disk with a window, by workspace path and by absolute path inside the folder', async () => {
    const readme: any = await editors().read('readme.md');
    assert.strictEqual(readme.source, 'disk');
    assert.ok(readme.text.includes('open workspace folder'));
    assert.strictEqual(readme.path, 'readme.md');
    const window: any = await editors().read('lines.txt', { fromLine: 10, toLine: 12 });
    assert.strictEqual(window.text, 'line 10\nline 11\nline 12');
    assert.strictEqual(window.lineCount, 31);
    const folder = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const absolute: any = await editors().read(path.join(folder, 'sub', 'nested.md'), { fromLine: 0, toLine: 0 });
    assert.strictEqual(absolute.text, '# Nested');
    assert.strictEqual(absolute.path, 'sub/nested.md');
    const backslashes: any = await editors().read('sub\\nested.md', { toLine: 0 });
    assert.strictEqual(backslashes.text, '# Nested');
    assert.ok(!vscode.workspace.textDocuments.some((doc) => doc.uri.fsPath.endsWith('lines.txt')), 'a disk read does not load the document');
  });

  test('read refuses paths outside the workspace with the open-it-first hint', async () => {
    await assert.rejects(async () => editors().read('../x'), /editors\.open/);
    const outside = path.resolve(path.dirname(vscode.workspace.workspaceFolders![0].uri.fsPath), 'files', 'sample.fixture');
    await assert.rejects(async () => editors().read(outside), /editors\.open/);
    await assert.rejects(async () => editors().read('nope-missing.txt'), /not found/);
  });

  test('after open and a dirty edit, read returns the unsaved text from the open document; tabs.list is:dirty finds it', async () => {
    await editors().open('lines.txt', { editor: 'text', preview: false });
    const editor = vscode.window.activeTextEditor!;
    assert.ok(await editor.edit((builder) => builder.insert(new vscode.Position(0, 0), 'EDITED ')));
    const out: any = await editors().read('lines.txt', { fromLine: 0, toLine: 0 });
    assert.strictEqual(out.source, 'open document');
    assert.strictEqual(out.text, 'EDITED line 00');
    assert.strictEqual(out.path, 'lines.txt');
    const dirty: any = tabs().list('is:dirty');
    assert.strictEqual(dirty.total, 1);
    assert.strictEqual(dirty.items[0].path, 'lines.txt');
    await vscode.commands.executeCommand('workbench.action.files.revert');
    const disk: any = await editors().read('lines.txt', { fromLine: 0, toLine: 0 });
    assert.strictEqual(disk.text, 'line 00');
  });
});
