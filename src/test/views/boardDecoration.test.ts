import * as assert from 'assert';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { BoardBusyState } from '../../host/boardBusyState';
import { BOARD_DECORATION_SCHEME, BoardDecorationProvider, boardRowUri } from '../../views/boardDecoration';
import { BoardsTreeProvider, type BoardListSource } from '../../views/boardsTreeProvider';

function editorEntry(name: string): BoardEntry {
  const folder = vscode.Uri.file(`/boards/${name}`);
  return {
    key: folder.fsPath.toLowerCase(),
    id: `t/${name}`,
    folder,
    source: 'folders',
    status: 'ok',
    name,
    manifest: parseBoardManifest({ schemaVersion: 1, name, permissions: {}, fileMasks: [`*.${name}`] }),
    issues: [],
    hasEntryHtml: true,
  };
}

suite('Boards tree decoration (default editor, busy)', () => {
  test('default editor: a D badge without colour; only its own scheme is decorated', () => {
    const provider = new BoardDecorationProvider();
    const decoration = provider.provideFileDecoration(boardRowUri('c:\\boards\\a b', true));
    assert.ok(decoration);
    assert.strictEqual(decoration.badge, 'D');
    assert.strictEqual(decoration.tooltip, 'Default editor');
    assert.strictEqual(decoration.color, undefined, 'the colour would tint the label too');
    assert.strictEqual(decoration.propagate, false);
    assert.strictEqual(provider.provideFileDecoration(vscode.Uri.file('/boards/a')), undefined);
    assert.strictEqual(boardRowUri('x').scheme, BOARD_DECORATION_SCHEME);
    provider.dispose();
  });

  test('busy: blue colour and no badge; both: blue D; neither: nothing', () => {
    const busy = new BoardBusyState();
    const provider = new BoardDecorationProvider(busy);
    const page = busy.panel('c:\\boards\\a b');
    assert.strictEqual(provider.provideFileDecoration(boardRowUri('c:\\boards\\a b')), undefined);
    page.set(true);
    const plain = provider.provideFileDecoration(boardRowUri('c:\\boards\\a b'));
    assert.ok(plain);
    assert.strictEqual(plain.badge, undefined);
    assert.strictEqual(plain.tooltip, 'Busy');
    assert.deepStrictEqual(plain.color, new vscode.ThemeColor('charts.blue'));
    const both = provider.provideFileDecoration(boardRowUri('c:\\boards\\a b', true));
    assert.ok(both);
    assert.strictEqual(both.badge, 'D');
    assert.strictEqual(both.tooltip, 'Default editor, busy');
    assert.deepStrictEqual(both.color, new vscode.ThemeColor('charts.blue'));
    page.set(false);
    assert.strictEqual(provider.provideFileDecoration(boardRowUri('c:\\boards\\a b')), undefined);
    provider.dispose();
  });

  test('a busy change fires onDidChangeFileDecorations with the row uris', () => {
    const busy = new BoardBusyState();
    const provider = new BoardDecorationProvider(busy);
    const fired: vscode.Uri[][] = [];
    provider.onDidChangeFileDecorations((uris) => void fired.push(uris as vscode.Uri[]));
    busy.panel('k').set(true);
    assert.strictEqual(fired.length, 1);
    assert.deepStrictEqual(fired[0].map((uri) => uri.toString()).sort(), [boardRowUri('k', false).toString(), boardRowUri('k', true).toString()].sort());
    provider.dispose();
  });

  test('only a default-editor or busy row gets the decoration uri; its label stays the board name', () => {
    const entries = [editorEntry('todo'), editorEntry('other'), editorEntry('third')];
    const registry: BoardListSource = { list: () => entries, onDidChange: () => ({ dispose: () => undefined }) };
    const busy = new BoardBusyState();
    const tree = new BoardsTreeProvider(registry, () => ({}), () => new Map([['t/todo', ['*.todo']]]), undefined, undefined, undefined, busy);
    const refreshes: number[] = [];
    tree.onDidChangeTreeData(() => void refreshes.push(1));
    try {
      const [group] = tree.getChildren();
      const [section] = tree.getChildren(group);
      const items = () => tree.getChildren(section).map((node) => tree.getTreeItem(node));
      let [todo, other, third] = items();
      assert.strictEqual(todo.resourceUri?.scheme, BOARD_DECORATION_SCHEME);
      assert.strictEqual(todo.label, 'todo');
      assert.ok(String(todo.description).startsWith('default editor'));
      assert.strictEqual(other.resourceUri, undefined);

      busy.panel(entries[2].key).set(true);
      assert.strictEqual(refreshes.length, 1, 'the tree refreshes when busy changes');
      [todo, other, third] = items();
      assert.strictEqual(other.resourceUri, undefined);
      assert.strictEqual(third.resourceUri?.scheme, BOARD_DECORATION_SCHEME);
      assert.strictEqual(third.resourceUri?.query, '', 'a busy row that is not a default editor');
      assert.ok(String(third.description).startsWith('busy · '));
      assert.ok((third.tooltip as vscode.MarkdownString).value.includes('Busy: its running processes are kept when the board reloads.'));
      assert.ok(!(other.tooltip as vscode.MarkdownString).value.includes('Busy:'));
      assert.ok(!String(other.description).includes('busy'));

      busy.panel(entries[0].key).set(true);
      [todo] = items();
      assert.strictEqual(todo.resourceUri?.query, 'default=1');
      assert.ok(String(todo.description).startsWith('busy · default editor · '));
    } finally {
      tree.dispose();
    }
  });
});
