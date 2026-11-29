import * as assert from 'assert';
import type * as vscode from 'vscode';
import { defaultMasksByBoard } from '../../associations/defaultEditorMarker';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';

const OURS = 'persephoneBoards.editor';
const uri = (fsPath: string): vscode.Uri => ({ fsPath, path: fsPath }) as vscode.Uri;

function board(name: string, masks: string[], priority = 0, extra: Partial<BoardEntry> = {}): BoardEntry {
  const folder = uri(`/boards/${name}`);
  return {
    key: folder.fsPath,
    id: `t/${name}`,
    folder,
    source: 'folders',
    status: 'ok',
    name,
    manifest: parseBoardManifest({ schemaVersion: 1, name, permissions: {}, fileMasks: masks, editorPriority: priority }),
    issues: [],
    hasEntryHtml: true,
    ...extra,
  };
}

const asObject = (map: Map<string, string[]>): Record<string, string[]> => Object.fromEntries(map);

suite('defaultMasksByBoard', () => {
  test('no workbench entry: no marker, even for a pin', () => {
    const entries = [board('a', ['*.aa'])];
    assert.deepStrictEqual(asObject(defaultMasksByBoard({ entries, boardMap: { '*.aa': 't/a' }, workbench: {} })), {});
  });

  test('the binary editor id counts as ours', () => {
    const entries = [board('a', ['*.aa'])];
    assert.deepStrictEqual(asObject(defaultMasksByBoard({ entries, boardMap: {}, workbench: { '*.aa': 'persephoneBoards.binaryEditor' } })), { 't/a': ['*.aa'] });
  });

  test('a pin counts only while the workbench entry is ours', () => {
    const entries = [board('a', ['*.aa'])];
    assert.deepStrictEqual(asObject(defaultMasksByBoard({ entries, boardMap: { '*.aa': 't/a' }, workbench: { '*.aa': OURS } })), { 't/a': ['*.aa'] });
    assert.deepStrictEqual(asObject(defaultMasksByBoard({ entries, boardMap: { '*.aa': 't/a' }, workbench: { '*.aa': 'other.editor' } })), {});
  });

  test('a workbench-only automatic entry marks the unique priority winner', () => {
    const entries = [board('a', ['*.aa'], 0), board('b', ['*.aa'], 5)];
    assert.deepStrictEqual(asObject(defaultMasksByBoard({ entries, boardMap: {}, workbench: { '*.aa': OURS } })), { 't/b': ['*.aa'] });
  });

  test('a tie gives no marker', () => {
    const entries = [board('a', ['*.aa'], 3), board('b', ['*.aa'], 3)];
    assert.deepStrictEqual(asObject(defaultMasksByBoard({ entries, boardMap: {}, workbench: { '*.aa': OURS } })), {});
  });

  test('a pin to another openable board wins over the priority winner', () => {
    const entries = [board('a', ['*.aa'], 0), board('b', ['*.aa'], 5)];
    assert.deepStrictEqual(asObject(defaultMasksByBoard({ entries, boardMap: { '*.aa': 't/a' }, workbench: { '*.aa': OURS } })), { 't/a': ['*.aa'] });
  });

  test('a user override (workbench names another editor) removes the marker; masks not listed by a board get none', () => {
    const entries = [board('a', ['*.aa', '*.bb'])];
    assert.deepStrictEqual(asObject(defaultMasksByBoard({ entries, boardMap: {}, workbench: { '*.aa': 'default', '*.bb': OURS, '*.zz': OURS } })), { 't/a': ['*.bb'] });
  });

  test('boards that cannot open are ignored', () => {
    const entries = [board('a', ['*.aa'], 0, { hasEntryHtml: false })];
    assert.deepStrictEqual(asObject(defaultMasksByBoard({ entries, boardMap: {}, workbench: { '*.aa': OURS } })), {});
  });
});
