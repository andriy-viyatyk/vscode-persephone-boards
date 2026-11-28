import * as assert from 'assert';
import type { BoardHostKind } from '../../host/boardPanelHooks';
import { isContentHost } from '../../board/contentHostGate';

suite('isContentHost', () => {
  const kinds: BoardHostKind[] = ['tab', 'editor', 'view'];
  const editorKinds = ['simple', 'content-host', 'stream-host'] as const;

  test('only an editor host of a content-host board', () => {
    for (const kind of kinds) {
      for (const editorKind of editorKinds) {
        const expected = kind === 'editor' && editorKind === 'content-host';
        assert.strictEqual(isContentHost(kind, { editorKind }), expected, `${kind} ${editorKind}`);
      }
      assert.strictEqual(isContentHost(kind, undefined), false);
    }
  });
});
