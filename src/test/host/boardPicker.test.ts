import * as assert from 'assert';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { boardPickItems } from '../../host/boardPicker';

function entry(name: string, manifest: Record<string, unknown> = {}, extra: Partial<BoardEntry> = {}): BoardEntry {
  const folder = vscode.Uri.file(`/boards/${name}`);
  return {
    key: folder.fsPath.toLowerCase(),
    id: `t/${name}`,
    folder,
    source: 'workspace',
    status: 'ok',
    name,
    manifest: parseBoardManifest({ schemaVersion: 1, name, permissions: {}, ...manifest }),
    issues: [],
    hasEntryHtml: true,
    ...extra,
  };
}

suite('boardPickItems', () => {
  test('Boards then Editors under separators; group, masks and description are searchable text; unopenable boards are left out', () => {
    const items = boardPickItems([
      entry('notes', { fileMasks: ['*.note'], description: 'Edits notes' }),
      entry('app', { description: 'An app' }),
      entry('global-app', {}, { source: 'global' }),
      entry('noindex', {}, { hasEntryHtml: false }),
    ]);
    assert.deepStrictEqual(
      items.map((item) => [item.kind === vscode.QuickPickItemKind.Separator ? 'sep' : 'item', item.label, item.description, item.detail]),
      [
        ['sep', 'Boards', undefined, undefined],
        ['item', 'app', 'Workspace', 'An app'],
        ['item', 'global-app', 'User', undefined],
        ['sep', 'Editors', undefined, undefined],
        ['item', 'notes', 'Workspace · *.note', 'Edits notes'],
      ],
    );
    assert.strictEqual(items[1].entry?.name, 'app');
  });

  test('no openable boards: no items (the caller shows the "No boards" message)', () => {
    assert.deepStrictEqual(boardPickItems([entry('noindex', {}, { hasEntryHtml: false })]), []);
  });
});
