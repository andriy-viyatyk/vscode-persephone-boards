import * as assert from 'assert';
import {
  BINARY_EDITOR_VIEW_TYPE,
  TEXT_EDITOR_VIEW_TYPE,
  isBoardEditorViewType,
  viewTypeForBoard,
  viewTypeForMask,
  type ViewTypeCandidate,
} from '../../board/boardEditorViewType';
import { parseBoardManifest } from '../../board/boardManifest';

function board(raw: Record<string, unknown>): ViewTypeCandidate {
  return { manifest: parseBoardManifest({ schemaVersion: 1, name: 'b', permissions: {}, fileMasks: ['*.aa'], ...raw }) };
}

suite('boardEditorViewType', () => {
  test('simple goes to the binary editor, content-host to the text editor, anything else to the text editor', () => {
    assert.strictEqual(viewTypeForBoard(board({ editorKind: 'simple' })), BINARY_EDITOR_VIEW_TYPE);
    assert.strictEqual(viewTypeForBoard(board({})), BINARY_EDITOR_VIEW_TYPE);
    assert.strictEqual(viewTypeForBoard(board({ editorKind: 'content-host' })), TEXT_EDITOR_VIEW_TYPE);
    assert.strictEqual(viewTypeForBoard(board({ editorKind: 'stream-host' })), TEXT_EDITOR_VIEW_TYPE);
    assert.strictEqual(viewTypeForBoard(board({ editorKind: 'nonsense' })), BINARY_EDITOR_VIEW_TYPE, 'an unknown kind is parsed as simple');
    assert.strictEqual(viewTypeForBoard({}), TEXT_EDITOR_VIEW_TYPE, 'no manifest');
  });

  test('isBoardEditorViewType knows exactly our two ids', () => {
    assert.ok(isBoardEditorViewType(TEXT_EDITOR_VIEW_TYPE));
    assert.ok(isBoardEditorViewType(BINARY_EDITOR_VIEW_TYPE));
    assert.ok(!isBoardEditorViewType('default'));
    assert.ok(!isBoardEditorViewType(undefined));
  });

  test('a mask takes the kind of the editorPriority winner; a cross-kind tie takes the text editor', () => {
    const simple = board({ editorPriority: 9 });
    const host = board({ editorKind: 'content-host', editorPriority: 5 });
    assert.strictEqual(viewTypeForMask([simple, host], '*.AA'), BINARY_EDITOR_VIEW_TYPE);
    assert.strictEqual(viewTypeForMask([board({ editorPriority: 5 }), host], '*.aa'), TEXT_EDITOR_VIEW_TYPE);
    assert.strictEqual(viewTypeForMask([board({}), board({})], '*.aa'), BINARY_EDITOR_VIEW_TYPE);
    assert.strictEqual(viewTypeForMask([host], '*.aa'), TEXT_EDITOR_VIEW_TYPE);
  });

  test('entries that do not list the mask are ignored; none listing it gives the text editor', () => {
    const other = board({ fileMasks: ['*.zz'], editorPriority: 99 });
    assert.strictEqual(viewTypeForMask([other, board({})], '*.aa'), BINARY_EDITOR_VIEW_TYPE);
    assert.strictEqual(viewTypeForMask([other], '*.aa'), TEXT_EDITOR_VIEW_TYPE);
    assert.strictEqual(viewTypeForMask([], '*.aa'), TEXT_EDITOR_VIEW_TYPE);
  });
});
