import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import type { BoardEntry, BoardSourceKind } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { buildBoardItem, buildBoardTree, escapeMarkdown, shortenPath } from '../../views/boardTreeModel';

const uri = (fsPath: string): vscode.Uri => ({ fsPath, path: fsPath.replace(/\\/g, '/') }) as vscode.Uri;

function entry(name: string, source: BoardSourceKind, extra: Partial<BoardEntry> & { version?: string; description?: string } = {}): BoardEntry {
  const { version, description, ...rest } = extra;
  const folder = rest.folder ?? uri(`/boards/${name}`);
  return {
    key: folder.fsPath.toLowerCase(),
    id: `t/${name}`,
    folder,
    source,
    status: 'ok',
    name,
    manifest: parseBoardManifest({ schemaVersion: 1, name, version, description, permissions: {} }),
    issues: [],
    hasEntryHtml: true,
    ...rest,
  };
}

const options = { home: '/home/me', workspaceRoots: ['/work/proj'], caseInsensitive: false };

suite('boardTreeModel', () => {
  test('model is pure: no runtime vscode import', () => {
    const text = fs.readFileSync(path.resolve(__dirname, '../../../src/views/boardTreeModel.ts'), 'utf8');
    assert.ok(!/^import (?!type).*from 'vscode'/m.test(text));
  });

  test('groups: only non-empty, fixed order, registry order inside, counts', () => {
    const entries = [entry('b', 'workspace'), entry('a', 'workspace'), entry('g', 'global')];
    const tree = buildBoardTree(entries, options);
    assert.deepStrictEqual(tree.map((branch) => [branch.group.label, branch.group.description]), [['Workspace', '2'], ['User', '1']]);
    assert.deepStrictEqual(tree[0].sections[0].children.map((item) => item.label), ['b', 'a']);
    assert.deepStrictEqual(buildBoardTree([], options), []);
    assert.deepStrictEqual(buildBoardTree([entry('f', 'folders')], options).map((branch) => branch.group.id), ['group:folders']);
  });

  test('sections: boards with fileMasks go under Editors, the rest under Boards; empty sections are left out', () => {
    const editor = (name: string): BoardEntry =>
      entry(name, 'workspace', { manifest: parseBoardManifest({ schemaVersion: 1, name, fileMasks: ['*.note'], permissions: {} }) });
    const tree = buildBoardTree([entry('app', 'workspace'), editor('notes'), entry('bad', 'workspace', { status: 'invalid', manifest: undefined, error: 'x' }), entry('g', 'global')], options);
    assert.deepStrictEqual(tree[0].group.description, '3');
    assert.deepStrictEqual(
      tree[0].sections.map((branch) => [branch.section.id, branch.section.label, branch.section.description, branch.children.map((item) => item.label)]),
      [
        ['section:workspace:boards', 'Boards', '2', ['app', 'bad']],
        ['section:workspace:editors', 'Editors', '1', ['notes']],
      ],
    );
    assert.deepStrictEqual(tree[1].sections.map((branch) => branch.section.section), ['boards']);
  });

  test('description: version, else home ~, else workspace-relative', () => {
    assert.strictEqual(buildBoardItem(entry('v', 'folders', { version: '1.2.0' }), options).description, 'v1.2.0');
    assert.strictEqual(buildBoardItem(entry('h', 'folders', { folder: uri('/home/me/boards/h') }), options).description, '~/boards/h');
    assert.strictEqual(buildBoardItem(entry('w', 'workspace', { folder: uri('/work/proj/.boards/w') }), options).description, '.boards/w');
    assert.strictEqual(buildBoardItem(entry('o', 'folders', { folder: uri('/other/o') }), options).description, '/other/o');
    assert.strictEqual(shortenPath('C:\\Users\\Me\\b', 'folders', { home: 'c:\\users\\me', caseInsensitive: true }), '~/b');
    assert.strictEqual(shortenPath('/home/mexico/b', 'folders', options), '/home/mexico/b');
  });

  test('the three entry states', () => {
    const ok = buildBoardItem(entry('ok', 'folders'), options);
    assert.deepStrictEqual([ok.state, ok.contextValue, ok.icon], ['ok', 'board.ok', { kind: 'codicon', id: 'layout' }]);

    const noEntry = buildBoardItem(entry('ne', 'folders', { hasEntryHtml: false }), options);
    assert.strictEqual(noEntry.state, 'noEntry');
    assert.strictEqual(noEntry.description, 'no index.html');
    assert.deepStrictEqual(noEntry.icon, { kind: 'codicon', id: 'warning', color: 'list.warningForeground' });
    assert.ok(noEntry.tooltip.note?.includes('no index.html'));

    const invalid = buildBoardItem(
      entry('bad', 'folders', { status: 'invalid', manifest: undefined, error: 'board-manifest.json is not valid JSON', hasEntryHtml: false }),
      options,
    );
    assert.strictEqual(invalid.state, 'invalid');
    assert.strictEqual(invalid.description, 'invalid');
    assert.deepStrictEqual(invalid.icon, { kind: 'codicon', id: 'error', color: 'list.errorForeground' });
    assert.strictEqual(invalid.tooltip.error, 'board-manifest.json is not valid JSON');
    assert.strictEqual(invalid.contextValue, 'board.invalid');
  });

  test('an incompatible board: error state, reason as tooltip error, no open command context, error-prefixed issues', () => {
    const reason = 'Requires bridge 9.0.0 or newer (current 1.67.0).';
    const issues = [{ level: 'error' as const, field: 'minBridgeVersion', message: reason }, { level: 'warning' as const, message: 'odd' }];
    const item = buildBoardItem(entry('inc', 'folders', { incompatible: reason, issues, manifest: parseBoardManifest({ schemaVersion: 1, name: 'inc', minBridgeVersion: '9.0.0', permissions: {} }) }), options);
    assert.strictEqual(item.state, 'incompatible');
    assert.strictEqual(item.description, 'needs bridge 9.0.0');
    assert.deepStrictEqual(item.icon, { kind: 'codicon', id: 'error', color: 'list.errorForeground' });
    assert.strictEqual(item.tooltip.error, reason);
    assert.strictEqual(item.contextValue, 'board.incompatible');
    assert.deepStrictEqual(item.tooltip.issues, [`Error: minBridgeVersion: ${reason}`, 'odd']);
    const rule1 = 'Object-form board permissions require minBridgeVersion 1.30.0 or newer.';
    assert.strictEqual(buildBoardItem(entry('inc2', 'folders', { incompatible: rule1 }), options).description, 'incompatible');
  });

  test('permission lines appear in the tooltip only when given', () => {
    assert.strictEqual(buildBoardItem(entry('p', 'folders'), options).tooltip.permissions, undefined);
    assert.strictEqual(buildBoardItem(entry('p', 'folders'), options, new Map(), []).tooltip.permissions, undefined);
    const item = buildBoardItem(entry('p', 'folders'), options, new Map(), ['Granted: Read files']);
    assert.deepStrictEqual(item.tooltip.permissions, ['Granted: Read files']);
    const tree = buildBoardTree([entry('p', 'folders')], options, new Map(), () => ['Denied for this session']);
    assert.deepStrictEqual(tree[0].sections[0].children[0].tooltip.permissions, ['Denied for this session']);
  });

  test('icons: svg and png are used, ico falls back to the codicon', () => {
    const svg = uri('/boards/x/icon.svg');
    assert.deepStrictEqual(buildBoardItem(entry('x', 'folders', { iconUri: svg }), options).icon, { kind: 'file', uri: svg });
    assert.deepStrictEqual(buildBoardItem(entry('y', 'folders', { iconUri: uri('/boards/y/icon.PNG') }), options).icon.kind, 'file');
    assert.deepStrictEqual(buildBoardItem(entry('z', 'folders', { iconUri: uri('/boards/z/icon.ico') }), options).icon, { kind: 'codicon', id: 'layout' });
  });

  test('tooltip lists description, folder and issues; warnings keep a board openable', () => {
    const item = buildBoardItem(
      entry('w', 'folders', { description: 'Does things', issues: [{ level: 'warning', field: 'permissions', message: 'No permissions declared' }, { level: 'warning', message: 'general' }] }),
      options,
    );
    assert.strictEqual(item.state, 'ok');
    assert.strictEqual(item.tooltip.description, 'Does things');
    assert.strictEqual(item.tooltip.folder, '/boards/w');
    assert.deepStrictEqual(item.tooltip.issues, ['permissions: No permissions declared', 'general']);
  });

  test('ids are stable across calls and equal the entry key', () => {
    const entries = [entry('a', 'folders'), entry('b', 'global')];
    const first = buildBoardTree(entries, options);
    const second = buildBoardTree(entries, options);
    assert.deepStrictEqual(first.map((b) => [b.group.id, b.sections.flatMap((x) => x.children).map((c) => c.id)]), second.map((b) => [b.group.id, b.sections.flatMap((x) => x.children).map((c) => c.id)]));
    assert.strictEqual(first[0].sections[0].children[0].id, entries[0].key);
  });

  test('editor-capable boards get board.ok.editor; the tooltip lists the masks they are the default for', () => {
    const withMask = (masks: string[]) =>
      entry('m', 'folders', { manifest: parseBoardManifest({ schemaVersion: 1, name: 'm', permissions: {}, fileMasks: masks }) });
    assert.strictEqual(buildBoardItem(withMask(['*.todo']), options).contextValue, 'board.ok.editor');
    assert.strictEqual(buildBoardItem(withMask(['*.{a,b}']), options).contextValue, 'board.ok');
    assert.strictEqual(buildBoardItem(entry('none', 'folders'), options).contextValue, 'board.ok');
    const item = buildBoardItem(withMask(['*.todo']), options, new Map([['t/m', ['*.todo']]]));
    assert.deepStrictEqual(item.tooltip.defaultFor, ['*.todo']);
    assert.strictEqual(buildBoardItem(withMask(['*.todo']), options).tooltip.defaultFor, undefined);
    // The description marks a default editor; without an association it is the plain description.
    const plain = buildBoardItem(withMask(['*.todo']), options).description;
    assert.strictEqual(item.description, `default editor · ${plain}`);
    assert.ok(!plain.includes('default editor'));
    assert.strictEqual(item.defaultEditor, true);
    assert.strictEqual(buildBoardItem(withMask(['*.todo']), options).defaultEditor, undefined);
  });

  test('escapeMarkdown neutralises markup', () => {
    assert.strictEqual(escapeMarkdown('a_b *c* [d](e) <x>'), 'a\\_b \\*c\\* \\[d\\]\\(e\\) \\<x\\>');
  });
});

suite('boardTreeModel: list origin tokens', () => {
  const ok = (name: string, extra: Partial<BoardEntry> = {}) => entry(name, 'workspace', extra);

  test('without an origin the context value is the bare state token', () => {
    assert.strictEqual(buildBoardItem(ok('a'), options).contextValue, 'board.ok');
  });

  test('ok, editor and noEntry boards get " ws.<origin> all.<origin>" appended to their state token', () => {
    const origin = { workspace: 'none', all: 'listed' } as const;
    assert.strictEqual(buildBoardItem(ok('a'), options, new Map(), [], origin).contextValue, 'board.ok ws.none all.listed');
    const editor = ok('e', { manifest: parseBoardManifest({ schemaVersion: 1, name: 'e', permissions: {}, fileMasks: ['*.todo'] }) });
    assert.strictEqual(buildBoardItem(editor, options, new Map(), [], origin).contextValue, 'board.ok.editor ws.none all.listed');
    assert.strictEqual(buildBoardItem(ok('n', { hasEntryHtml: false }), options, new Map(), [], origin).contextValue, 'board.noEntry ws.none all.listed');
  });

  test('invalid and incompatible boards never carry origin tokens (no list menus)', () => {
    const origin = { workspace: 'none', all: 'none' } as const;
    assert.strictEqual(buildBoardItem(ok('bad', { status: 'invalid', manifest: undefined, error: 'x' }), options, new Map(), [], origin).contextValue, 'board.invalid');
    assert.strictEqual(buildBoardItem(ok('inc', { incompatible: 'Requires bridge 9.0.0 or newer.' }), options, new Map(), [], origin).contextValue, 'board.incompatible');
  });

  test('buildBoardTree asks the origin callback for every board', () => {
    const tree = buildBoardTree([ok('a'), ok('b')], options, new Map(), () => [], (e) => ({ workspace: 'dotBoards', all: e.name === 'a' ? 'none' : 'listed' }));
    assert.deepStrictEqual(tree[0].sections[0].children.map((item) => item.contextValue), ['board.ok ws.dotBoards all.none', 'board.ok ws.dotBoards all.listed']);
  });
});

suite('buildBoardItem busy', () => {
  const item = (busy: boolean, defaultFor: string[] = []) =>
    buildBoardItem(entry('busy', 'folders'), options, new Map(defaultFor.length > 0 ? [['t/busy', defaultFor]] : []), [], undefined, busy);

  test('busy sets the flag, the tooltip flag and the description prefix; idle sets nothing', () => {
    assert.strictEqual(item(false).busy, undefined);
    assert.strictEqual(item(false).tooltip.busy, undefined);
    const busy = item(true);
    assert.strictEqual(busy.busy, true);
    assert.strictEqual(busy.tooltip.busy, true);
    assert.ok(busy.description.startsWith('busy · '));
    assert.ok(item(true, ['*.x']).description.startsWith('busy · default editor · '));
  });

  test('buildBoardTree asks isBusy for every board', () => {
    const tree = buildBoardTree([entry('a', 'folders'), entry('b', 'folders')], options, new Map(), () => [], undefined, (e) => e.name === 'b');
    assert.deepStrictEqual(tree[0].sections[0].children.map((child) => child.busy), [undefined, true]);
  });
});
