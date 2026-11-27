import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  boardDisplayName,
  boardStableIdentity,
  isBoardStandalone,
  parseBoardManifest,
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
    for (const file of ['stringList.ts', 'fileMask.ts', 'boardPermissions.ts', 'boardManifest.ts']) {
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

  test('todo has a secondary view', () => {
    const { manifest } = parseBoardManifest(loadFixture('todo'));
    assert.deepStrictEqual(manifest.fileMasks, ['*.todo.json']);
    assert.strictEqual(manifest.editorPriority, 200);
    assert.strictEqual(manifest.secondaryViews[0].id, 'lists');
    assert.strictEqual(boardStableIdentity(manifest), 'Persephone/Todo');
  });

  test('sqlite-viewer: execute and secondary view html', () => {
    const { manifest } = parseBoardManifest(loadFixture('sqlite-viewer'));
    assert.ok(manifest.fileMasks.length >= 2);
    assert.ok(manifest.permissions.flags.execute);
    assert.ok(manifest.secondaryViews.some((view) => view.html === 'tables.html'));
  });

  test('chess is a standalone tool', () => {
    const { manifest } = parseBoardManifest(loadFixture('chess'));
    assert.deepStrictEqual(manifest.fileMasks, []);
    assert.strictEqual(isBoardStandalone(manifest), true);
    assert.strictEqual(isBoardStandalone({ ...manifest, standalone: false }), false);
  });

  test('claude-agent: Persephone-only fields stay untouched in raw, no issues', () => {
    const parsed = parseBoardManifest(loadFixture('claude-agent'));
    for (const key of ['service', 'serviceInterfaces', 'uses']) {
      assert.ok(key in parsed.raw, key);
    }
    assert.strictEqual(parsed.manifest.settings.length, 6);
    // Persephone's `enum` setting type is not supported: that one entry is dropped with a warning, nothing else.
    assert.deepStrictEqual(parsed.issues.map((issue) => issue.field), ['settings.cross-board-permission-ceiling']);
  });

  test('theme-editor: capabilities in raw and themes permission', () => {
    const parsed = parseBoardManifest(loadFixture('theme-editor'));
    assert.ok('capabilities' in parsed.raw);
    assert.ok(parsed.manifest.permissions.flags.themes);
  });

  test('missing permissions warns and denies', () => {
    const parsed = parseBoardManifest({ schemaVersion: 1 });
    assert.strictEqual(parsed.manifest.permissions.declared, false);
    assert.ok(parsed.issues.some((issue) => issue.field === 'permissions'));
  });

  test('invalid fileSystem and write without scope warn', () => {
    const unknown = parseBoardManifest({ schemaVersion: 1, permissions: { fileSystem: 'everything' } });
    assert.ok(unknown.issues.some((issue) => issue.field === 'permissions.fileSystem'));
    assert.strictEqual(unknown.manifest.permissions.flags.fileSystem, false);
    const write = parseBoardManifest({ schemaVersion: 1, permissions: { fileSystemWrite: true } });
    assert.ok(write.issues.some((issue) => issue.field === 'permissions.fileSystemWrite'));
    const fine = parseBoardManifest({ schemaVersion: 1, permissions: { fileSystem: 'workspace', fileSystemWrite: true } });
    assert.strictEqual(fine.issues.length, 0);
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

  test('secondary views drop empty, "::" and duplicate ids', () => {
    const { manifest } = parseBoardManifest({
      schemaVersion: 1,
      secondaryViews: [{ id: 'a' }, { id: 'a', title: 'dup' }, { id: '' }, { id: 'x::y' }, 5, { id: ' b ', html: ' b.html ' }],
    });
    assert.deepStrictEqual(manifest.secondaryViews, [
      { id: 'a', html: undefined, title: undefined },
      { id: 'b', html: 'b.html', title: undefined },
    ]);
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
    const parsed = parseBoardManifest({ schemaVersion: 1, permissions: {}, settings: input });
    assert.deepStrictEqual(parsed.manifest.settings, [{ id: 'a', type: 'boolean', default: true, label: 'a' }]);
    assert.deepStrictEqual(parsed.issues.map((issue) => issue.field).sort(), ['settings', 'settings.a']);
    assert.strictEqual(parsed.raw.settings, input);
    assert.deepStrictEqual(parseBoardManifest({ schemaVersion: 1, permissions: {}, settings: 'x' }).manifest.settings, []);
  });
});
