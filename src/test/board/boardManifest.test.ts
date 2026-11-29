import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  boardDisplayName,
  boardManifestCompatibility,
  boardStableIdentity,
  isBoardStandalone,
  parseBoardManifest,
  parseBoardManifestText,
} from '../../board/boardManifest';

// Compiled to out/test/board/, so the repo root is three levels up.
const REPO_ROOT = path.resolve(__dirname, '../../..');
const FIXTURES = path.join(REPO_ROOT, 'test-fixtures', 'manifests');
const BOARD_SOURCES = path.join(REPO_ROOT, 'src', 'board');

function loadFixture(name: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, `${name}.json`), 'utf8'));
}

suite('boardManifest', () => {
  test('pure files do not import vscode', () => {
    for (const file of ['stringList.ts', 'fileMask.ts', 'boardPermissions.ts', 'boardManifest.ts', 'boardCompatibility.ts', 'boardOpenability.ts', 'boardSettings.ts']) {
      const source = fs.readFileSync(path.join(BOARD_SOURCES, file), 'utf8');
      assert.ok(!/from\s+['"]vscode['"]|require\(\s*['"]vscode['"]/.test(source), `${file} imports vscode`);
    }
  });

  test('there is no barrel file in src/board', () => {
    assert.ok(!fs.existsSync(path.join(BOARD_SOURCES, 'index.ts')));
  });

  test('every fixture parses without throwing', () => {
    const names = fs.readdirSync(FIXTURES).filter((file) => file.endsWith('.json'));
    assert.ok(names.length >= 7);
    for (const file of names) {
      const parsed = parseBoardManifest(JSON.parse(fs.readFileSync(path.join(FIXTURES, file), 'utf8')));
      assert.ok(parsed.manifest, file);
      assert.strictEqual(parsed.manifest.schemaVersion, 1, file);
    }
  });

  test('drawio-viewer', () => {
    const { manifest, wantsDefault } = parseBoardManifest(loadFixture('drawio-viewer'));
    assert.deepStrictEqual(manifest.fileMasks, ['*.drawio']);
    assert.strictEqual(manifest.editorPriority, 100);
    assert.strictEqual(manifest.editorKind, 'content-host');
    assert.ok(wantsDefault);
    assert.ok(manifest.permissions.flags.fileSystem === 'board');
    assert.ok(manifest.languages !== undefined);
    assert.strictEqual(isBoardStandalone(manifest), false);
  });

  test('todo: secondaryViews is ignored with a warning', () => {
    const { manifest, issues, raw } = parseBoardManifest(loadFixture('todo'));
    assert.deepStrictEqual(manifest.fileMasks, ['*.todo.json']);
    assert.strictEqual(manifest.editorPriority, 200);
    assert.ok(!('secondaryViews' in manifest));
    assert.ok('secondaryViews' in raw);
    assert.ok(issues.some((issue) => issue.field === 'secondaryViews' && /Persephone/.test(issue.message) && /no effect/.test(issue.message)));
    assert.strictEqual(boardStableIdentity(manifest), 'Persephone/Todo');
  });

  test('sqlite-viewer: execute permission, masks', () => {
    const { manifest } = parseBoardManifest(loadFixture('sqlite-viewer'));
    assert.ok(manifest.fileMasks.length >= 2);
    assert.ok(manifest.permissions.flags.execute);
  });

  test('chess is a standalone tool', () => {
    const { manifest } = parseBoardManifest(loadFixture('chess'));
    assert.deepStrictEqual(manifest.fileMasks, []);
    assert.strictEqual(isBoardStandalone(manifest), true);
    assert.strictEqual(isBoardStandalone({ ...manifest, standalone: false }), false);
  });

  test('claude-agent: Persephone-only fields stay in raw, each ignored once with a warning; enum settings are kept', () => {
    const parsed = parseBoardManifest(loadFixture('claude-agent'));
    for (const key of ['service', 'serviceInterfaces', 'uses']) {
      assert.ok(key in parsed.raw, key);
      assert.strictEqual(parsed.issues.filter((issue) => issue.field === key).length, 1, key);
    }
    assert.strictEqual(parsed.manifest.settings.length, 7);
    assert.ok(parsed.manifest.settings.some((setting) => setting.type === 'enum'));
    assert.ok(!parsed.issues.some((issue) => issue.field?.startsWith('settings')));
    assert.ok(parsed.issues.some((issue) => issue.field === 'permissions.service'));
  });

  test('theme-editor: capabilities warns, themes permission is parsed and warned as ignored', () => {
    const parsed = parseBoardManifest(loadFixture('theme-editor'));
    assert.ok('capabilities' in parsed.raw);
    assert.ok(parsed.manifest.permissions.flags.themes);
    assert.deepStrictEqual(parsed.issues.map((issue) => issue.field).sort(), ['capabilities', 'permissions.themes']);
  });

  test('every Persephone-only declaration warns once, only when present', () => {
    const fields = ['service', 'serviceInterfaces', 'uses', 'contentProviders', 'capabilities', 'browserUrlMasks', 'folderEditorMasks', 'folderEditorPriority', 'secondaryViews', 'guides'];
    assert.deepStrictEqual(parseBoardManifest({ schemaVersion: 1, permissions: {} }).issues, []);
    const parsed = parseBoardManifest({ schemaVersion: 1, permissions: {}, ...Object.fromEntries(fields.map((field) => [field, 'x'])) });
    assert.deepStrictEqual(parsed.issues.map((issue) => issue.field), fields);
    assert.ok(parsed.issues.every((issue) => issue.level === 'warning'));
  });

  test('singleInstance, singleInstanceMasks and minAppVersion are parsed and kept, no behaviour, no warning', () => {
    const parsed = parseBoardManifest({ schemaVersion: 1, permissions: {}, singleInstance: true, singleInstanceMasks: ['*.A'], minAppVersion: '1.2.3' });
    assert.strictEqual(parsed.manifest.singleInstance, true);
    assert.deepStrictEqual(parsed.manifest.singleInstanceMasks, ['*.a']);
    assert.strictEqual(parsed.manifest.minAppVersion, '1.2.3');
    assert.deepStrictEqual(parsed.issues, []);
  });

  test('minBridgeVersion: trimmed when usable, else undefined with a warning', () => {
    assert.strictEqual(parseBoardManifest({ schemaVersion: 1, permissions: {}, minBridgeVersion: ' 1.30.0 ' }).manifest.minBridgeVersion, '1.30.0');
    assert.strictEqual(parseBoardManifest({ schemaVersion: 1, permissions: {}, minBridgeVersion: 'v1.30' }).manifest.minBridgeVersion, 'v1.30');
    for (const bad of ['1.2.x', 'latest', 5, '']) {
      const parsed = parseBoardManifest({ schemaVersion: 1, permissions: {}, minBridgeVersion: bad });
      assert.strictEqual(parsed.manifest.minBridgeVersion, undefined, String(bad));
      assert.deepStrictEqual(parsed.issues.map((issue) => [issue.field, issue.message]), [
        ['minBridgeVersion', '"minBridgeVersion" is not a usable version (expected like "1.30.0"); ignored.'],
      ]);
    }
    assert.deepStrictEqual(parseBoardManifest({ schemaVersion: 1, permissions: {} }).issues, []);
  });

  test('boardManifestCompatibility: object permissions need minBridgeVersion >= 1.30.0; the gate is 1.67.0', () => {
    const verdict = (raw: Record<string, unknown>) => boardManifestCompatibility(parseBoardManifest({ schemaVersion: 1, ...raw }).manifest);
    assert.deepStrictEqual(verdict({ permissions: {} }), { compatible: false, reason: 'Object-form board permissions require minBridgeVersion 1.30.0 or newer.' });
    assert.deepStrictEqual(verdict({ permissions: {}, minBridgeVersion: '1.30.0' }), { compatible: true });
    assert.deepStrictEqual(verdict({ permissions: {}, minBridgeVersion: '1.67.1' }), { compatible: false, reason: 'Requires bridge 1.67.1 or newer (current 1.67.0).' });
    assert.deepStrictEqual(verdict({}), { compatible: true }, 'no permissions object: rule 1 does not apply');
    assert.deepStrictEqual(verdict({ minBridgeVersion: '2' }), { compatible: false, reason: 'Requires bridge 2 or newer (current 1.67.0).' });
  });

  test('editorKind stream-host warns that it is not offered as a file editor; simple and content-host do not', () => {
    const streamHost = parseBoardManifest({ schemaVersion: 1, permissions: {}, editorKind: 'stream-host' });
    assert.strictEqual(streamHost.manifest.editorKind, 'stream-host');
    assert.deepStrictEqual(streamHost.issues.map((issue) => [issue.level, issue.field, issue.message]), [
      ['warning', 'editorKind', 'stream-host boards are not supported in VS Code; this board is not offered as a file editor.'],
    ]);
    for (const kind of ['simple', 'content-host']) {
      assert.deepStrictEqual(parseBoardManifest({ schemaVersion: 1, permissions: {}, editorKind: kind }).issues, [], kind);
    }
    const odd = parseBoardManifest({ schemaVersion: 1, permissions: {}, editorKind: 'weird' });
    assert.strictEqual(odd.manifest.editorKind, 'simple');
    assert.ok(odd.issues.some((issue) => issue.field === 'editorKind'));
  });

  test('missing permissions warns and denies', () => {
    const parsed = parseBoardManifest({ schemaVersion: 1 });
    assert.strictEqual(parsed.manifest.permissions.declared, false);
    assert.ok(parsed.issues.some((issue) => issue.field === 'permissions'));
  });

  test('invalid fileSystem, "workspace" and fileSystemWrite warn and grant nothing', () => {
    const unknown = parseBoardManifest({ schemaVersion: 1, permissions: { fileSystem: 'everything' } });
    assert.ok(unknown.issues.some((issue) => issue.field === 'permissions.fileSystem'));
    assert.strictEqual(unknown.manifest.permissions.flags.fileSystem, false);
    const write = parseBoardManifest({ schemaVersion: 1, permissions: { fileSystemWrite: true } });
    assert.ok(write.issues.some((issue) => issue.field === 'permissions.fileSystemWrite'));
    const workspace = parseBoardManifest({ schemaVersion: 1, permissions: { fileSystem: 'workspace', fileSystemWrite: true } });
    assert.strictEqual(workspace.manifest.permissions.flags.fileSystem, false);
    assert.deepStrictEqual(workspace.issues.map((issue) => issue.field), ['permissions.fileSystem', 'permissions.fileSystemWrite']);
    assert.strictEqual(parseBoardManifest({ schemaVersion: 1, permissions: { fileSystem: 'board', execute: true } }).issues.length, 0);
  });

  test('dashboard-mask-test: folder masks and empty strings', () => {
    const { manifest } = parseBoardManifest(loadFixture('dashboard-mask-test'));
    assert.deepStrictEqual(manifest.folderMasks, ['*/tasks']);
    assert.strictEqual(manifest.author, '');
    assert.strictEqual(boardStableIdentity(manifest), undefined);
  });

  test('editorPriority of -1, NaN and "x" yields 0', () => {
    for (const value of [-1, NaN, 'x', 0, Infinity]) {
      
      assert.strictEqual(parseBoardManifest({ schemaVersion: 1, editorPriority: value }).manifest.editorPriority, 0);
    }
    assert.strictEqual(parseBoardManifest({ schemaVersion: 1, editorPriority: 5 }).manifest.editorPriority, 5);
  });

  test('wrong-typed interpreted fields warn; unknown keys do not', () => {
    const parsed = parseBoardManifest({ schemaVersion: 1, permissions: {}, fileMasks: 'x', name: 3, screenshot: 'a.png', whatever: true });
    const fields = parsed.issues.map((issue) => issue.field);
    assert.deepStrictEqual(fields.sort(), ['fileMasks', 'name']);
  });

  test('schemaVersion other than 1 warns but still loads', () => {
    const parsed = parseBoardManifest({ schemaVersion: 7, name: 'x', permissions: {} });
    assert.strictEqual(parsed.manifest.schemaVersion, 7);
    assert.ok(parsed.issues.some((issue) => issue.field === 'schemaVersion'));
  });

  test('parse never throws on garbage and does not mutate raw', () => {
    for (const input of [null, undefined, 5, 'x', [], {}]) {
      assert.ok(parseBoardManifest(input).manifest);
    }
    const input = { schemaVersion: 1, fileMasks: ['DRAWIO'] };
    parseBoardManifest(input);
    assert.deepStrictEqual(input.fileMasks, ['DRAWIO']);
  });

  test('display name and identity', () => {
    assert.strictEqual(boardDisplayName({ name: '  Todo ' }, 'folder'), 'Todo');
    assert.strictEqual(boardDisplayName({ name: ' ' }, 'folder'), 'folder');
    assert.strictEqual(boardDisplayName(undefined, 'folder'), 'folder');
    assert.strictEqual(boardStableIdentity({ author: ' A ', name: 'N' }), 'A/N');
    assert.strictEqual(boardStableIdentity({ name: 'N' }), undefined);
  });

  test('settings: [] when absent, typed declarations when valid, warnings forwarded, raw untouched', () => {
    assert.deepStrictEqual(parseBoardManifest({ schemaVersion: 1, permissions: {} }).manifest.settings, []);
    const input = [{ id: 'a', type: 'boolean', default: true }, { id: 'a', type: 'boolean', default: false }, 7];
    const parsed = parseBoardManifest({ schemaVersion: 1, permissions: {}, author: 'me', name: 'n', settings: input });
    assert.deepStrictEqual(parsed.manifest.settings, [{ id: 'a', type: 'boolean', default: true, label: 'a' }]);
    assert.deepStrictEqual(parsed.issues.map((issue) => issue.field).sort(), ['settings', 'settings.a']);
    assert.strictEqual(parsed.raw.settings, input);
    assert.deepStrictEqual(parseBoardManifest({ schemaVersion: 1, permissions: {}, author: 'me', name: 'n', settings: 'x' }).manifest.settings, []);
  });

  test('settings go through the identity precondition', () => {
    const settings = [{ id: 'a', type: 'boolean', default: true }];
    const identityIssue = (raw: Record<string, unknown>) => {
      const parsed = parseBoardManifest({ schemaVersion: 1, permissions: {}, settings, ...raw });
      return { count: parsed.manifest.settings.length, messages: parsed.issues.filter((issue) => issue.field === 'settings').map((issue) => issue.message) };
    };
    assert.deepStrictEqual(identityIssue({}), { count: 0, messages: ['Board settings require a stable board identity; missing author and name.'] });
    assert.deepStrictEqual(identityIssue({ name: 'n' }), { count: 0, messages: ['Board settings require a stable board identity; missing author.'] });
    assert.deepStrictEqual(identityIssue({ author: ' a ', name: ' ' }), { count: 0, messages: ['Board settings require a stable board identity; missing name.'] });
    assert.deepStrictEqual(identityIssue({ author: 'a', name: 'n' }), { count: 1, messages: [] });
  });
});

suite('parseBoardManifestText', () => {
  const text = JSON.stringify({ schemaVersion: 1, name: 'n', author: 'a', permissions: {} });

  test('parses a valid manifest, with or without a BOM', () => {
    assert.strictEqual(parseBoardManifestText(text)?.manifest.name, 'n');
    assert.strictEqual(parseBoardManifestText(String.fromCharCode(0xfeff) + text)?.manifest.name, 'n');
  });

  test('bad JSON, arrays, scalars and null give undefined', () => {
    for (const bad of ['{ not json', '[]', '"x"', '42', 'null', '']) {
      assert.strictEqual(parseBoardManifestText(bad), undefined, bad);
    }
  });
});
