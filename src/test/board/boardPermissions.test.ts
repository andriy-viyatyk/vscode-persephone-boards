import * as assert from 'assert';
import { BoardPermissionQuery, normalizePermissions } from '../../board/boardPermissions';

suite('boardPermissions', () => {
  test('absent, array and non-object deny everything and are undeclared', () => {
    for (const input of [undefined, [], ['service'], 'x', null, 5]) {
      const normalized = normalizePermissions(input);
      assert.strictEqual(normalized.declared, false);
      const query = new BoardPermissionQuery(normalized);
      assert.ok(!query.allows('execute'));
      assert.ok(!query.allows('service'));
      assert.ok(!query.allows('clipboardRead'));
      assert.strictEqual(query.fileSystemMode(), false);
      assert.strictEqual(query.networkMode(), false);
    }
  });

  test('an object with all-false flags is declared and denies everything', () => {
    const normalized = normalizePermissions({ execute: false, fileSystem: false, network: false });
    assert.strictEqual(normalized.declared, true);
    const query = new BoardPermissionQuery(normalized);
    assert.ok(query.isDeclared());
    assert.strictEqual(query.allows('execute'), false);
    assert.strictEqual(query.fileSystemMode(), false);
  });

  test('unknown fileSystem / network values become false', () => {
    const { flags } = normalizePermissions({ fileSystem: 'weird', network: 'sure', execute: 'yes' });
    assert.strictEqual(flags.fileSystem, false);
    assert.strictEqual(flags.network, false);
    assert.strictEqual(flags.execute, false);
  });

  test('valid modes are kept', () => {
    const query = BoardPermissionQuery.fromManifest({ fileSystem: 'board', network: 'internet', themes: true });
    assert.strictEqual(query.fileSystemMode(), 'board');
    assert.strictEqual(query.networkMode(), 'internet');
    assert.ok(query.allows('fileSystem'));
    assert.ok(query.allows('themes'));
  });
});
