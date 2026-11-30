import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { boardManifestCompatibility, parseBoardManifest } from '../../board/boardManifest';

const BOARDS = path.resolve(__dirname, '../../../samples/workspace/.boards');

function readManifest(folder: string) {
  return parseBoardManifest(JSON.parse(fs.readFileSync(path.join(BOARDS, folder, 'board-manifest.json'), 'utf8')));
}

function readHtml(folder: string): string {
  return fs.readFileSync(path.join(BOARDS, folder, 'index.html'), 'utf8');
}

/** The minimum bridge version each sample declares: the highest of the members it uses (see portableBoards.test.ts). */
const MIN_BRIDGE_VERSION: Record<string, string> = {
  'hello-board': '1.30.0',
  'todo-board': '1.30.0',
  'fs-probe': '1.41.0',
  'dev-tool-board': '1.30.0',
  'network-board': '1.67.0',
  'app-call-board': '1.59.0',
  'chrome-board': '1.49.0', // breadcrumb (1.49.0)
  'bytes-board': '1.41.0', // readFile (1.41.0)
};

const sampleFolders = fs.readdirSync(BOARDS, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

suite('sample boards (all)', () => {
  test('the samples are the eight expected boards', () => {
    assert.deepStrictEqual([...sampleFolders].sort(), Object.keys(MIN_BRIDGE_VERSION).sort());
  });

  for (const folder of sampleFolders) {
    test(`${folder}: manifest, files and style rules`, () => {
      const parsed = readManifest(folder);
      assert.deepStrictEqual(parsed.issues, []);
      assert.deepStrictEqual(boardManifestCompatibility(parsed.manifest), { compatible: true });
      assert.strictEqual(parsed.manifest.minBridgeVersion, MIN_BRIDGE_VERSION[folder]);
      const html = readHtml(folder);
      assert.ok(!/(?:src|href)="https?:/i.test(html), 'no external resources');
      assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(html), 'no hardcoded colors');
      assert.ok(!/innerHTML/.test(html), 'no innerHTML');
      assert.ok(html.includes('<link rel="stylesheet" href="board-base.css">'), 'links board-base.css');
      assert.ok(fs.existsSync(path.join(BOARDS, folder, 'board-base.css')), 'board-base.css exists');
      assert.ok(fs.existsSync(path.join(BOARDS, folder, 'icon.svg')), 'icon.svg exists');
    });
  }
});

suite('todo-board sample', () => {
  const { manifest } = readManifest('todo-board');

  test('is a content-host editor of *.todo files with no permissions', () => {
    assert.strictEqual(manifest.editorKind, 'content-host');
    assert.deepStrictEqual(manifest.fileMasks, ['*.todo']);
    assert.strictEqual(manifest.permissions.flags.fileSystem, false);
  });

  test('reads the content once and listens for changes; no dirty marker', () => {
    const html = readHtml('todo-board');
    assert.ok(html.includes('host.getContent()'));
    assert.ok(html.includes('host.onContentChange('));
    assert.ok(html.includes('host.setContent('));
    assert.ok(!/dirty/i.test(html));
  });
});

suite('fs-probe sample', () => {
  const { manifest } = readManifest('fs-probe');

  test('uses the board file scope, never full', () => {
    assert.strictEqual(manifest.permissions.flags.fileSystem, 'board');
    assert.strictEqual(manifest.permissions.flags.execute, false);
    assert.strictEqual(manifest.permissions.flags.network, false);
  });
});

suite('dev-tool-board sample', () => {
  const { manifest } = readManifest('dev-tool-board');
  const html = readHtml('dev-tool-board');

  test('requests execute only', () => {
    assert.strictEqual(manifest.permissions.flags.execute, true);
    assert.strictEqual(manifest.permissions.flags.fileSystem, false);
    assert.strictEqual(manifest.permissions.flags.network, false);
  });

  test('declares lines, delayMs and mode as enum settings with the documented defaults', () => {
    const byId = new Map(manifest.settings.map((s) => [s.id, s]));
    const expected: Record<string, { default: string; options: string[] }> = {
      lines: { default: '12', options: ['6', '12', '24'] },
      delayMs: { default: '500', options: ['200', '500', '1000'] },
      mode: { default: 'normal', options: ['normal', 'fail'] },
    };
    assert.strictEqual(manifest.settings.length, 3);
    for (const [id, want] of Object.entries(expected)) {
      const declared = byId.get(id);
      assert.ok(declared, id);
      assert.strictEqual(declared.type, 'enum');
      assert.strictEqual(declared.default, want.default);
      assert.deepStrictEqual(declared.options?.map((option) => option.value), want.options);
      assert.ok(html.includes(`'${id}'`) || html.includes(`"${id}"`), `${id} is used by index.html`);
    }
  });

  test('runs through persephone.execute / executeNode and reads settings with persephone.settings', () => {
    assert.ok(html.includes('P.executeNode('));
    assert.ok(html.includes('P.execute('));
    assert.ok(html.includes('P.settings.get('));
    assert.ok(html.includes('P.settings.onChange('));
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

  test('declares repo only; the token lives in persephone.var, not in a setting', () => {
    const byId = new Map(manifest.settings.map((s) => [s.id, s]));
    const repo = byId.get('repo');
    assert.ok(repo);
    assert.strictEqual(repo.type, 'string');
    assert.strictEqual(repo.default, 'microsoft/vscode');
    assert.strictEqual(manifest.settings.length, 1);
    const pattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
    assert.ok(html.includes('[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+'), 'page validates owner/name');
    assert.ok(pattern.test(String(repo.default)));
  });

  test('the token is only kept with persephone.var and sent as the Authorization header', () => {
    assert.ok(html.includes('P.var.set('));
    assert.ok(html.includes('P.var.delete('));
    assert.ok(html.includes("typeof P.var.show === 'function'"));
    const lines = html.split(/\r?\n/).filter((line) => /config\.token|TOKEN_NAME/.test(line));
    assert.ok(lines.length > 0);
    for (const line of lines) {
      assert.ok(!/console\.|textContent|innerHTML|setText|showMessage|storage/.test(line), `unsafe use: ${line.trim()}`);
    }
    assert.ok(lines.some((line) => line.includes('Authorization')));
  });

  test('remote data goes through persephone.fetch; the avatar is shown from a blob: URL', () => {
    assert.ok(html.includes('P.fetch('));
    assert.ok(html.includes('URL.createObjectURL'));
    assert.ok(!/img\.src = parsed/.test(html), 'no remote image source');
  });
});

suite('app-call-board sample', () => {
  const { manifest } = readManifest('app-call-board');

  test('asks appScripting and nothing else; runs a command, reads a setting and shows a refused settings change', () => {
    const flags = manifest.permissions.flags;
    assert.strictEqual(flags.appScripting, true);
    assert.deepStrictEqual([flags.fileSystem, flags.execute, flags.network, flags.openExternal], [false, false, false, false]);
    const html = readHtml('app-call-board');
    assert.ok(html.includes('commands.execute'));
    assert.ok(html.includes('workbench.action.toggleSidebarVisibility'));
    assert.ok(html.includes('settings["editor.fontSize"]'));
    assert.ok(html.includes('persephoneBoards.mcp.enabled'));
  });
});
