import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseBoardManifest } from '../../board/boardManifest';

const SAMPLE = path.resolve(__dirname, '../../../samples/workspace/.boards/hello-board');

suite('sample board', () => {
  test('manifest parses without issues', () => {
    const parsed = parseBoardManifest(JSON.parse(fs.readFileSync(path.join(SAMPLE, 'board-manifest.json'), 'utf8')));
    assert.deepStrictEqual(parsed.issues, []);
    assert.strictEqual(parsed.manifest.name, 'Hello Board');
    assert.strictEqual(parsed.manifest.permissions.declared, true);
  });

  test('index.html exists, has no external resources and no hardcoded colors', () => {
    const html = fs.readFileSync(path.join(SAMPLE, 'index.html'), 'utf8');
    assert.ok(!/(?:src|href)="https?:/i.test(html));
    assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(html));
    assert.ok(fs.existsSync(path.join(SAMPLE, 'icon.svg')));
  });
});
