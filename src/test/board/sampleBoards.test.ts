import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseBoardManifest } from '../../board/boardManifest';

const BOARDS = path.resolve(__dirname, '../../../samples/workspace/.boards');

function readManifest(folder: string) {
  return parseBoardManifest(JSON.parse(fs.readFileSync(path.join(BOARDS, folder, 'board-manifest.json'), 'utf8')));
}

function readHtml(folder: string): string {
  return fs.readFileSync(path.join(BOARDS, folder, 'index.html'), 'utf8');
}

const sampleFolders = fs.readdirSync(BOARDS, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

suite('sample boards (all)', () => {
  test('the temporary settings-check probe is gone', () => {
    assert.ok(!fs.existsSync(path.join(BOARDS, 'settings-check')));
  });

  for (const folder of sampleFolders) {
    test(`${folder}: manifest, files and style rules`, () => {
      assert.deepStrictEqual(readManifest(folder).issues, []);
      const html = readHtml(folder);
      assert.ok(!/(?:src|href)="https?:/i.test(html), 'no external resources');
      assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(html), 'no hardcoded colors');
      assert.ok(!/innerHTML/.test(html), 'no innerHTML');
      assert.ok(fs.existsSync(path.join(BOARDS, folder, 'icon.svg')), 'icon.svg exists');
    });
  }
});

suite('dev-tool-board sample', () => {
  const { manifest } = readManifest('dev-tool-board');
  const html = readHtml('dev-tool-board');

  test('requests execute only', () => {
    assert.strictEqual(manifest.permissions.flags.execute, true);
    assert.strictEqual(manifest.permissions.flags.fileSystem, false);
    assert.strictEqual(manifest.permissions.flags.network, false);
  });

  test('declares lines, delayMs and mode with the documented defaults', () => {
    const byId = new Map(manifest.settings.map((s) => [s.id, s]));
    const expected: Record<string, { type: string; default: unknown; options: unknown[] }> = {
      lines: { type: 'number', default: 12, options: [6, 12, 24] },
      delayMs: { type: 'number', default: 500, options: [200, 500, 1000] },
      mode: { type: 'string', default: 'normal', options: ['normal', 'fail'] },
    };
    assert.strictEqual(manifest.settings.length, 3);
    for (const [id, want] of Object.entries(expected)) {
      const declared = byId.get(id);
      assert.ok(declared, id);
      assert.strictEqual(declared.type, want.type);
      assert.strictEqual(declared.default, want.default);
      assert.deepStrictEqual(declared.options, want.options);
      assert.ok(declared.options?.includes(declared.default), `${id} options contain the default`);
      assert.ok(html.includes(`'${id}'`) || html.includes(`"${id}"`), `${id} is used by index.html`);
    }
  });

  test('checks has("settings") before using boardApi.settings', () => {
    const hasAt = html.indexOf("has('settings')");
    const useAt = html.indexOf('boardApi.settings');
    assert.ok(hasAt >= 0 && useAt >= 0 && hasAt <= useAt);
  });
});

suite('network-board sample', () => {
  const { manifest } = readManifest('network-board');
  const html = readHtml('network-board');

  test('requests network internet only', () => {
    assert.strictEqual(manifest.permissions.flags.network, 'internet');
    assert.strictEqual(manifest.permissions.flags.execute, false);
    assert.strictEqual(manifest.permissions.flags.fileSystem, false);
  });

  test('declares repo and the secret githubToken', () => {
    const byId = new Map(manifest.settings.map((s) => [s.id, s]));
    const repo = byId.get('repo');
    const token = byId.get('githubToken');
    assert.ok(repo && token);
    assert.strictEqual(repo.type, 'string');
    assert.strictEqual(repo.default, 'microsoft/vscode');
    assert.strictEqual(token.type, 'string');
    assert.strictEqual(token.secret, true);
    assert.strictEqual(token.default, '');
    const pattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
    assert.ok(html.includes('[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+'), 'page validates owner/name');
    assert.ok(pattern.test(String(repo.default)));
  });

  test('checks has("network") before using boardApi.network', () => {
    const hasAt = html.indexOf("has('network')");
    const useAt = html.indexOf('boardApi.network');
    assert.ok(hasAt >= 0 && useAt >= 0 && hasAt <= useAt);
  });

  test('githubToken is only read from settings or sent as the Authorization header', () => {
    const lines = html.split(/\r?\n/).filter((line) => line.includes('githubToken'));
    assert.ok(lines.length > 0);
    for (const line of lines) {
      assert.ok(!/console\.|textContent|innerHTML|setText|showMessage/.test(line), `unsafe use: ${line.trim()}`);
    }
    assert.ok(lines.some((line) => line.includes('Authorization')));
  });
});
