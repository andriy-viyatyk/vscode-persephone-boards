/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
// Real ports in the extension host (`main` launch, no workspace folder). Mutating members are called on the
// node objects directly, never through `lm.invokeTool` (a mutating call there opens a modal confirmation).
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createEditorsNode } from '../../agent/nodes/editorsNode';
import { createTabsNode } from '../../agent/nodes/tabsNode';
import { createVsCodeEditorsPort } from '../../agent/vscode/editorsPort';
import { createVsCodeTabsPort } from '../../agent/vscode/tabsPort';

const BOARDS = path.resolve(__dirname, '../../../test-fixtures/boards');
const FILES = path.resolve(__dirname, '../../../test-fixtures/files');
const FIXTURE = path.join(FILES, 'sample.fixture');
const NOMATCH = path.join(FILES, 'sample.nomatch');
// Written by this suite and never opened in the window (other suites open the files under test-fixtures).
let NEVER_OPENED = '';

const editors = () => createEditorsNode({ port: createVsCodeEditorsPort() });
const tabs = () => createTabsNode({ port: createVsCodeTabsPort() });

async function waitFor(ready: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready() && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** Reverts and closes every editor (an unsaved untitled document would otherwise open a save dialog). */
async function closeEverything(): Promise<void> {
  for (let guard = 0; guard < 30 && vscode.window.tabGroups.all.some((group) => group.tabs.length > 0); guard++) {
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await vscode.commands.executeCommand('vscode.setEditorLayout', { orientation: 0, groups: [{}] });
  await waitFor(() => vscode.window.tabGroups.all.length === 1);
}

suite('editors and tabs nodes (extension host)', () => {
  let tempDir = '';

  suiteSetup(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-editors-'));
    NEVER_OPENED = path.join(tempDir, 'never-opened.txt');
    fs.writeFileSync(NEVER_OPENED, 'never opened\n');
  });
  suiteTeardown(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  setup(closeEverything);
  teardown(closeEverything);

  test('open as text makes the file the active editor; a missing file is refused', async () => {
    const out: any = await editors().open(FIXTURE, { editor: 'text' });
    assert.strictEqual(out.opened, true);
    assert.strictEqual(out.tab.kind, 'text');
    assert.strictEqual(out.group, 1);
    const active: any = editors().active;
    assert.strictEqual(vscode.Uri.parse(active.uri).fsPath.toLowerCase(), FIXTURE.toLowerCase());
    assert.ok(active.language.length > 0);
    assert.strictEqual(active.untitled, false);
    await assert.rejects(async () => editors().open(path.join(FILES, 'does-not-exist.txt')), /not found/);
  });

  test('open beside creates a second editor group showing the file (the epic split-editor exit)', async () => {
    await editors().open(FIXTURE, { editor: 'text' });
    const out: any = await editors().open(FIXTURE, { column: 'beside', editor: 'text' });
    assert.strictEqual(out.groups, 2, JSON.stringify(out));
    assert.strictEqual(out.group, 2, JSON.stringify(out));
    assert.strictEqual(vscode.window.tabGroups.all.length, 2);
    const viaDefault: any = await editors().open(NOMATCH, { column: 'active' });
    assert.strictEqual(viaDefault.opened, true);
    assert.strictEqual(viaDefault.confirmed, undefined, JSON.stringify(viaDefault));
  });

  test('open with a selection and preview false', async () => {
    const out: any = await editors().open(FIXTURE, { editor: 'text', preview: false, selection: [0, 0, 0, 3] });
    assert.strictEqual(out.tab.preview, false);
    const active: any = editors().active;
    assert.deepStrictEqual(active.selections, [[0, 0, 0, 3]]);
    assert.strictEqual(active.selectedText, 'sam');
  });

  test('read: an open document outside the workspace is readable by uri, fsPath and active; a closed outside file is refused', async () => {
    await editors().open(FIXTURE, { editor: 'text' });
    const uri = vscode.Uri.file(FIXTURE).toString();
    const byUri: any = await editors().read(uri);
    assert.strictEqual(byUri.source, 'open document');
    assert.strictEqual(byUri.text, 'sample\n');
    const byPath: any = await editors().read(FIXTURE);
    assert.strictEqual(byPath.source, 'open document');
    assert.strictEqual(((await editors().read()) as any).text, 'sample\n');
    await assert.rejects(async () => editors().read(NEVER_OPENED), /editors\.open/);
    await assert.rejects(async () => editors().read('../x'), /editors\.open|workspace/);
    assert.ok(!vscode.workspace.textDocuments.some((doc) => doc.uri.fsPath.toLowerCase() === NEVER_OPENED.toLowerCase()), 'a refused read must not load the document');
  });

  test('read returns unsaved text of a dirty document; save writes nothing for a clean one', async () => {
    await editors().open(FIXTURE, { editor: 'text' });
    const editor = vscode.window.activeTextEditor!;
    assert.ok(await editor.edit((builder) => builder.insert(new vscode.Position(0, 0), 'UNSAVED ')));
    const out: any = await editors().read(FIXTURE, { fromLine: 0, toLine: 0 });
    assert.strictEqual(out.dirty, true);
    assert.strictEqual(out.text, 'UNSAVED sample');
    assert.strictEqual(((await tabs().list('is:dirty')) as any).total, 1);
    // revert so the fixture is never written
    await vscode.commands.executeCommand('workbench.action.files.revert');
    const clean: any = await editors().save(FIXTURE);
    assert.deepStrictEqual([clean.saved, clean.alreadySaved], [true, true]);
  });

  test('openUntitled and the Save As refusal', async () => {
    const out: any = await editors().openUntitled('hello', 'markdown');
    assert.strictEqual(out.untitled, true);
    assert.strictEqual(out.language, 'markdown');
    assert.strictEqual(out.scheme, 'untitled');
    assert.strictEqual(((editors().active) as any).uri, out.uri);
    await assert.rejects(async () => editors().save(), /saveAs/);
    await assert.rejects(async () => editors().openUntitled('x', 'no-such-language-id'), /Unknown language/);
  });

  test('diff opens a diff tab', async () => {
    const out: any = await editors().diff(FIXTURE, NOMATCH);
    assert.strictEqual(out.tab.kind, 'diff', JSON.stringify(out));
    assert.strictEqual(((tabs().list('kind:diff')) as any).total, 1);
  });

  test('select updates the active editor selection and selected text; a range past the end is clamped', async () => {
    await editors().open(FIXTURE, { editor: 'text' });
    const out: any = await editors().select([0, 0, 0, 3]);
    assert.strictEqual(out.editor.selectedText, 'sam');
    assert.deepStrictEqual((editors().active as any).selections, [[0, 0, 0, 3]]);
    const clamped: any = await editors().select([[0, 1, 0, 2], [0, 0, 99, 0]], { reveal: 'top' });
    assert.strictEqual(clamped.clamped, true);
    assert.strictEqual(clamped.selected, 2);
    await assert.rejects(async () => editors().select([0, 0, 0, 1], { target: NOMATCH }), /No visible text editor/);
  });

  test('tabs.groups and tabs.list report kinds and the open file', async () => {
    await editors().open(FIXTURE, { editor: 'text', preview: false });
    await editors().diff(FIXTURE, NOMATCH);
    const list: any = tabs().list();
    const kinds = list.items.map((item: any) => item.kind).sort();
    assert.deepStrictEqual(kinds, ['diff', 'text']);
    const groups: any = tabs().groups;
    assert.strictEqual(groups.length, 1);
    assert.strictEqual(groups[0].tabCount, 2);
    assert.strictEqual(((tabs().list('group:1 kind:text')) as any).total, 1);
    assert.strictEqual(((tabs().list('sample.fixture')) as any).total >= 1, true);
  });

  test('split, setLayout and getLayout round trip, including a 2x2 grid; focus changes the active group', async () => {
    await editors().open(FIXTURE, { editor: 'text' });
    const split: any = await tabs().split('right');
    assert.strictEqual(split.groups.length, 2);
    const two: any = await tabs().setLayout('two-columns');
    assert.strictEqual(two.layout.groupCount, 2);
    const grid: any = await tabs().setLayout('grid');
    assert.strictEqual(grid.layout.groupCount, 4, JSON.stringify(grid));
    assert.strictEqual(grid.groups.length, 4);
    const read: any = await tabs().getLayout();
    assert.strictEqual(read.groupCount, 4);
    assert.strictEqual(read.groups.length, 2);
    assert.strictEqual(read.groups[0].groups.length, 2);
    await tabs().focus(1);
    await waitFor(() => vscode.window.tabGroups.activeTabGroup.viewColumn === 1);
    assert.strictEqual(vscode.window.tabGroups.activeTabGroup.viewColumn, 1);
    await tabs().focus(2);
    await waitFor(() => vscode.window.tabGroups.activeTabGroup.viewColumn === 2);
    assert.strictEqual(vscode.window.tabGroups.activeTabGroup.viewColumn, 2);
    const single: any = await tabs().setLayout('single');
    assert.strictEqual(single.groups.length, 1);
    await assert.rejects(async () => tabs().focus(5), /No editor group 5/);
  });

  test('close by path; a dirty tab is refused and reported, then closeGroup', async () => {
    await editors().open(FIXTURE, { editor: 'text', preview: false });
    await editors().open(NOMATCH, { editor: 'text', preview: false });
    const editor = vscode.window.activeTextEditor!;
    assert.ok(await editor.edit((builder) => builder.insert(new vscode.Position(0, 0), 'X')));
    const refused: any = await tabs().close(NOMATCH);
    assert.strictEqual(refused.closed, 0);
    assert.strictEqual(refused.skippedDirty.length, 1);
    assert.strictEqual(((tabs().list('is:dirty')) as any).total, 1, 'the dirty tab is still open');
    await vscode.commands.executeCommand('workbench.action.files.revert');
    const closed: any = await tabs().close(FIXTURE);
    assert.strictEqual(closed.closed, 1);
    await waitFor(() => ((tabs().list()) as any).total === 1);
    assert.strictEqual(((tabs().list()) as any).total, 1);
    await tabs().split('right');
    assert.strictEqual(vscode.window.tabGroups.all.length, 2);
    const group: any = await tabs().closeGroup(2);
    assert.strictEqual(group.closed, true);
    await waitFor(() => vscode.window.tabGroups.all.length === 1);
    assert.strictEqual(vscode.window.tabGroups.all.length, 1);
    await assert.rejects(async () => tabs().close('nope.txt'), /No tab matches/);
  });

  test('reads change nothing: no tab, document, layout or focus differs after a batch of reads', async () => {
    await editors().open(FIXTURE, { editor: 'text' });
    await tabs().split('right');
    const snapshot = () =>
      JSON.stringify({
        groups: vscode.window.tabGroups.all.map((group) => [group.viewColumn, group.isActive, group.tabs.map((tab) => tab.label)]),
        documents: vscode.workspace.textDocuments.map((doc) => doc.uri.toString()).sort(),
        active: vscode.window.activeTextEditor?.document.uri.toString(),
      });
    const before = snapshot();
    const uri = vscode.Uri.file(FIXTURE).toString();
    void editors().active;
    void editors().visible;
    void editors().documents;
    await editors().read(uri);
    await editors().read();
    tabs().list('is:active');
    void tabs().groups;
    await tabs().getLayout();
    await assert.rejects(async () => editors().read(NEVER_OPENED));
    assert.strictEqual(snapshot(), before);
  });
});

suite('editors.open with a custom editor (extension host)', () => {
  let previous: string[] | undefined;
  const config = () => vscode.workspace.getConfiguration('persephoneBoards');

  suiteSetup(async () => {
    previous = config().inspect<string[]>('boardFolders')?.globalValue;
    await config().update('boardFolders', [BOARDS], vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('persephoneBoards.refresh');
  });

  suiteTeardown(async () => {
    await config().update('boardFolders', previous, vscode.ConfigurationTarget.Global);
    await closeEverything();
  });

  test('a view type opens a board tab that tabs.list flags with board: true', async () => {
    const out: any = await editors().open(FIXTURE, { editor: 'persephoneBoards.editor' });
    assert.strictEqual(out.tab?.kind, 'custom', JSON.stringify(out));
    assert.strictEqual(out.tab.board, true);
    const listed: any = tabs().list('kind:custom');
    assert.strictEqual(listed.total, 1);
    assert.strictEqual(listed.items[0].board, true);
    assert.strictEqual(listed.items[0].viewType, 'persephoneBoards.editor');
  });

  test('the binary view type opens the bytes-board sample on a binary file; tabs.list flags it as a board', async () => {
    const samples = path.resolve(__dirname, '../../../samples/workspace');
    await config().update('boardFolders', [BOARDS, path.join(samples, '.boards')], vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('persephoneBoards.refresh');
    const out: any = await editors().open(path.join(samples, 'sample.bytes'), { editor: 'persephoneBoards.binaryEditor' });
    assert.strictEqual(out.tab?.kind, 'custom', JSON.stringify(out));
    assert.strictEqual(out.tab.board, true);
    const listed: any = tabs().list('kind:custom');
    const item = listed.items.find((candidate: any) => candidate.viewType === 'persephoneBoards.binaryEditor');
    assert.ok(item, JSON.stringify(listed));
    assert.strictEqual(item.board, true);
  });
});
