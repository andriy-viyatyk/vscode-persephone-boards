import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  OBJECT_PERMISSION_BRIDGE_VERSION,
  PERSEPHONE_BRIDGE_VERSION,
  compareVersions,
  normalizeVersionRequirement,
  parseVersion,
} from '../../bridge/persephoneVersion';

suite('persephoneVersion', () => {
  test('the pinned versions', () => {
    assert.strictEqual(PERSEPHONE_BRIDGE_VERSION, '1.67.0');
    assert.strictEqual(OBJECT_PERMISSION_BRIDGE_VERSION, '1.30.0');
  });

  test('the module is pure and import-free (host and webview builds both import it)', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../../src/bridge/persephoneVersion.ts'), 'utf8');
    assert.ok(!/^\s*import\s|require\(/m.test(source));
  });

  test('parseVersion: v prefix, missing and non-numeric parts', () => {
    assert.deepStrictEqual(parseVersion('1.30.0'), [1, 30, 0]);
    assert.deepStrictEqual(parseVersion('v1.2'), [1, 2]);
    assert.deepStrictEqual(parseVersion('1.x.3'), [1, 0, 3]);
  });

  test('compareVersions(current, latest): 1 when latest is newer, -1 when older, 0 when equal', () => {
    assert.strictEqual(compareVersions('1.67.0', '1.67.1'), 1);
    assert.strictEqual(compareVersions('1.67.0', '1.66.9'), -1);
    assert.strictEqual(compareVersions('1.67.0', '1.67.0'), 0);
    assert.strictEqual(compareVersions('1.67', '1.67.0'), 0);
    assert.strictEqual(compareVersions('v1.67.0', '1.67'), 0);
    assert.strictEqual(compareVersions('1.67.0', '2'), 1);
    assert.strictEqual(compareVersions('1.67.0', '1.100'), 1, 'numeric, not lexical');
    assert.strictEqual(compareVersions('1.x', '1.0'), 0, 'non-numeric parts are 0');
  });

  test('normalizeVersionRequirement: trim, optional v, digits and dots only', () => {
    assert.strictEqual(normalizeVersionRequirement(' 1.30.0 '), '1.30.0');
    assert.strictEqual(normalizeVersionRequirement('v1.2'), 'v1.2');
    assert.strictEqual(normalizeVersionRequirement('2'), '2');
    for (const bad of ['1.2.x', '', 'latest', '1..2', '1.2.', '^1.2', 5, null, undefined, {}]) {
      assert.strictEqual(normalizeVersionRequirement(bad), undefined, String(bad));
    }
  });
});
