import * as assert from 'assert';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { BOARD_DECORATION_SCHEME, BoardDecorationProvider, defaultEditorRowUri } from '../../views/boardDecoration';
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

suite('Boards tree default-editor badge', () => {
  test('the provider decorates only its own scheme, with a coloured D badge', () => {
    const provider = new BoardDecorationProvider();
    const decoration = provider.provideFileDecoration(defaultEditorRowUri('c:\\boards\\a b'));
    assert.ok(decoration);
    assert.strictEqual(decoration.badge, 'D');
    assert.strictEqual(decoration.color, undefined, 'no colour: it would tint the label too');
    assert.strictEqual(decoration.propagate, false);
    assert.strictEqual(provider.provideFileDecoration(vscode.Uri.file('/boards/a')), undefined);
    assert.strictEqual(defaultEditorRowUri('x').scheme, BOARD_DECORATION_SCHEME);
  });

  test('only a default-editor row gets the decoration uri; its label stays the board name', () => {
    const entries = [editorEntry('todo'), editorEntry('other')];
    const registry: BoardListSource = { list: () => entries, onDidChange: () => ({ dispose: () => undefined }) };
    const tree = new BoardsTreeProvider(registry, () => ({}), () => new Map([['t/todo', ['*.todo']]]));
    try {
      const [group] = tree.getChildren();
      const [section] = tree.getChildren(group);
      const [todo, other] = tree.getChildren(section).map((node) => tree.getTreeItem(node));
      assert.strictEqual(todo.resourceUri?.scheme, BOARD_DECORATION_SCHEME);
      assert.strictEqual(todo.label, 'todo');
      assert.ok(String(todo.description).startsWith('default editor'));
      assert.strictEqual(other.resourceUri, undefined);
    } finally {
      tree.dispose();
    }
  });
});
