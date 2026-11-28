import * as assert from 'assert';
import { boardOpenBlocker, isOpenable } from '../../board/boardOpenability';
import type { BoardEntry } from '../../board/boardEntry';
import type { ParsedManifest } from '../../board/boardManifest';

const manifest = {} as ParsedManifest;
const entry = (extra: Partial<Pick<BoardEntry, 'status' | 'error' | 'incompatible' | 'hasEntryHtml' | 'manifest'>> = {}) => ({
  status: 'ok' as const,
  hasEntryHtml: true,
  manifest,
  ...extra,
});

suite('boardOpenability', () => {
  test('a valid, compatible board with index.html opens', () => {
    assert.strictEqual(boardOpenBlocker(entry()), undefined);
    assert.ok(isOpenable(entry()));
  });

  test('invalid: the manifest error', () => {
    const invalid = entry({ status: 'invalid', error: 'board-manifest.json is not valid JSON', manifest: undefined, hasEntryHtml: false });
    assert.strictEqual(boardOpenBlocker(invalid), 'board-manifest.json is not valid JSON');
    assert.ok(!isOpenable(invalid));
    assert.strictEqual(boardOpenBlocker(entry({ status: 'invalid', manifest: undefined })), 'The manifest is invalid');
  });

  test('incompatible: the reason; no index.html: its own text', () => {
    assert.strictEqual(boardOpenBlocker(entry({ incompatible: 'Requires bridge 9.0.0 or newer (current 1.67.0).' })), 'Requires bridge 9.0.0 or newer (current 1.67.0).');
    assert.strictEqual(boardOpenBlocker(entry({ hasEntryHtml: false })), 'index.html is missing');
    assert.ok(!isOpenable(entry({ hasEntryHtml: false })));
  });

  test('order of reasons: invalid, then incompatible, then index.html', () => {
    const both = entry({ incompatible: 'incompat', hasEntryHtml: false });
    assert.strictEqual(boardOpenBlocker(both), 'incompat');
    const all = entry({ status: 'invalid', error: 'bad', incompatible: 'incompat', hasEntryHtml: false });
    assert.strictEqual(boardOpenBlocker(all), 'bad');
  });
});
