import * as assert from 'assert';
import { uniqueUntitledName } from '../../opening/contentOpener';
import { selectionFor } from '../../opening/linkOpener';
import { editorTarget, MAX_OPEN_CONTENT_CHARS, parseOpenContent } from '../../opening/openContentRequest';

const message = (options: unknown): string => {
  try {
    parseOpenContent(options);
  } catch (error: unknown) {
    const record = error as { message: string; boardCode?: string };
    assert.strictEqual(record.boardCode, undefined, 'plain error');
    return record.message;
  }
  throw new Error('expected a failure');
};

suite('opening openContent', () => {
  test('host-side messages', () => {
    assert.strictEqual(message(undefined), 'openContent() expects an options object, e.g. { editor: "md-view" }.');
    assert.strictEqual(message({}), 'openContent() requires an "editor" id, e.g. { editor: "md-view" }.');
    assert.strictEqual(message({ editor: '  ' }), 'openContent() requires an "editor" id, e.g. { editor: "md-view" }.');
    assert.strictEqual(message({ editor: 'board-editor:x' }), 'openContent() cannot open another board — pass a built-in editor id.');
    assert.strictEqual(message({ editor: 'monaco', content: 5 }), 'openContent() "content" must be a string.');
    assert.strictEqual(
      message({ editor: 'monaco', content: 'x'.repeat(MAX_OPEN_CONTENT_CHARS + 1) }),
      `openContent() content is too large (${MAX_OPEN_CONTENT_CHARS + 1} characters, limit 16777216). Write it to a file and use openRawLink() instead.`,
    );
    assert.doesNotThrow(() => parseOpenContent({ editor: 'monaco', content: 'x'.repeat(MAX_OPEN_CONTENT_CHARS) }));
  });

  test('defaults, title trim and limit, and the editor map', () => {
    assert.deepStrictEqual(parseOpenContent({ editor: ' md-view ' }), { editor: 'md-view', language: 'plaintext', languageGiven: false, title: 'untitled', content: '' });
    const parsed = parseOpenContent({ editor: 'monaco', language: ' json ', title: `  ${'t'.repeat(300)} `, content: '{}' });
    assert.deepStrictEqual([parsed.language, parsed.languageGiven, parsed.title.length], ['json', true, 200]);
    assert.strictEqual(editorTarget('md-view'), 'markdown');
    for (const other of ['monaco', 'text', 'grid-json', 'unknown-editor']) {
      assert.strictEqual(editorTarget(other), 'text');
    }
  });

  test('untitled names are unique and slash-free', () => {
    assert.strictEqual(uniqueUntitledName('Report', new Set()), 'Report');
    assert.strictEqual(uniqueUntitledName('a/b\\c', new Set()), 'a-b-c');
    assert.strictEqual(uniqueUntitledName('Report', new Set(['report'])), 'Report (2)');
    assert.strictEqual(uniqueUntitledName('Report', new Set(['report', 'report (2)'])), 'Report (3)');
  });

  test('selection: first match on or after revealLine, else the line start, else the first match', () => {
    const lines = ['alpha', 'beta needle', 'gamma', 'needle again'];
    assert.deepStrictEqual(selectionFor(lines, { highlightText: 'needle' }), [1, 5, 1, 11]);
    assert.deepStrictEqual(selectionFor(lines, { highlightText: 'needle', revealLine: 3 }), [3, 0, 3, 6]);
    assert.deepStrictEqual(selectionFor(lines, { revealLine: 3 }), [2, 0, 2, 0]);
    assert.deepStrictEqual(selectionFor(lines, { highlightText: 'nothing', revealLine: 2 }), [1, 0, 1, 0]);
    assert.strictEqual(selectionFor(lines, {}), undefined);
    assert.deepStrictEqual(selectionFor(lines, { revealLine: 99 }), [3, 0, 3, 0]);
  });
});
