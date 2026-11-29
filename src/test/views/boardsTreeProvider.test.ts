import * as assert from 'assert';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { BoardsTreeProvider, type BoardListSource } from '../../views/boardsTreeProvider';

function entry(name: string, extra: Partial<BoardEntry> = {}): BoardEntry {
  const folder = vscode.Uri.file(`/boards/${name}`);
  return {
    key: folder.fsPath.toLowerCase(),
    id: `t/${name}`,
    folder,
    source: 'folders',
    status: 'ok',
    name,
    manifest: parseBoardManifest({ schemaVersion: 1, name, permissions: {} }),
    issues: [],
    hasEntryHtml: true,
    ...extra,
  };
}

class FakeRegistry implements BoardListSource {
  entries: BoardEntry[] = [];
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;
  list(): readonly BoardEntry[] {
    return this.entries;
  }
  fire(): void {
    this.emitter.fire();
  }
}

suite('BoardsTreeProvider', () => {
  let registry: FakeRegistry;
  let provider: BoardsTreeProvider;

  setup(() => {
    registry = new FakeRegistry();
    registry.entries = [
      entry('good'),
      entry('noindex', { hasEntryHtml: false }),
      entry('bad', { status: 'invalid', manifest: undefined, error: 'broken', hasEntryHtml: false }),
      entry('glob', { source: 'global' }),
    ];
    provider = new BoardsTreeProvider(registry, () => ({ home: '/nowhere', workspaceRoots: [] }));
  });
  teardown(() => provider.dispose());

  test('roots are the non-empty groups, then their sections; boards follow', () => {
    const roots = provider.getChildren();
    assert.deepStrictEqual(roots.map((node) => (node.kind === 'group' ? node.label : '?')), ['All Workspaces', 'User']);
    const sections = provider.getChildren(roots[0]);
    assert.deepStrictEqual(sections.map((node) => (node.kind === 'section' ? node.label : '?')), ['Boards']);
    const items = provider.getChildren(sections[0]);
    assert.deepStrictEqual(items.map((node) => (node.kind === 'board' ? node.label : '?')), ['good', 'noindex', 'bad']);
    assert.deepStrictEqual(provider.getChildren(items[0]), []);
  });

  test('sections: Boards expanded, Editors collapsed, each with a stable id and its count', () => {
    registry.entries = [entry('app'), entry('notes', { manifest: parseBoardManifest({ schemaVersion: 1, name: 'notes', fileMasks: ['*.note'], permissions: {} }) })];
    const [boards, editors] = provider.getChildren(provider.getChildren()[0]).map((node) => provider.getTreeItem(node));
    assert.deepStrictEqual([boards.id, boards.label, boards.description, boards.collapsibleState], ['section:folders:boards', 'Boards', '1', vscode.TreeItemCollapsibleState.Expanded]);
    assert.deepStrictEqual([editors.id, editors.label, editors.description, editors.collapsibleState], ['section:folders:editors', 'Editors', '1', vscode.TreeItemCollapsibleState.Collapsed]);
  });

  test('tree items: group expanded; command only for board.ok with the key as argument', () => {
    const roots = provider.getChildren();
    const group = provider.getTreeItem(roots[0]);
    assert.strictEqual(group.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
    assert.strictEqual(group.command, undefined);
    assert.strictEqual(group.id, 'group:folders');
    assert.strictEqual(group.description, '3');

    const [good, noindex, bad] = provider.getChildren(provider.getChildren(roots[0])[0]).map((node) => provider.getTreeItem(node));
    assert.strictEqual(good.contextValue, 'board.ok');
    assert.strictEqual(good.command?.command, 'persephoneBoards.openBoard');
    assert.strictEqual(good.command?.arguments?.[0], registry.entries[0].key);
    assert.strictEqual(good.id, registry.entries[0].key);
    assert.strictEqual(noindex.contextValue, 'board.noEntry');
    assert.strictEqual(noindex.command, undefined);
    assert.strictEqual(bad.contextValue, 'board.invalid');
    assert.strictEqual(bad.command, undefined);
    assert.ok(bad.tooltip instanceof vscode.MarkdownString && bad.tooltip.value.includes('broken'));
    assert.ok(bad.iconPath instanceof vscode.ThemeIcon && bad.iconPath.id === 'error');
  });

  test('permission lines reach the tooltip and a permission change refreshes the tree', () => {
    const changed = new vscode.EventEmitter<void>();
    let lines: string[] = ['Granted: Run programs'];
    const withPermissions = new BoardsTreeProvider(
      registry,
      () => ({ home: '/nowhere', workspaceRoots: [] }),
      () => new Map(),
      undefined,
      { describe: () => lines, onDidChange: changed.event },
    );
    let fired = 0;
    withPermissions.onDidChangeTreeData(() => fired++);
    const render = (): string => {
      const first = withPermissions.getChildren(withPermissions.getChildren(withPermissions.getChildren()[0])[0])[0];
      const tooltip = withPermissions.getTreeItem(first).tooltip;
      return tooltip instanceof vscode.MarkdownString ? tooltip.value : '';
    };
    assert.ok(render().includes('Granted: Run programs'));
    lines = [];
    changed.fire();
    assert.strictEqual(fired, 1);
    assert.ok(!render().includes('Granted'));
    withPermissions.dispose();
    changed.dispose();
  });

  test('registry onDidChange fires onDidChangeTreeData', () => {
    let fired = 0;
    const subscription = provider.onDidChangeTreeData(() => fired++);
    registry.fire();
    registry.entries = [];
    registry.fire();
    subscription.dispose();
    assert.strictEqual(fired, 2);
    assert.deepStrictEqual(provider.getChildren(), []);
  });
});
