/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import type { InspectResult, SettingsPort, SettingsTarget, WorkspaceInfo } from '../../agent/nodes/settingsNode';
import { createSettingsNode } from '../../agent/nodes/settingsNode';
import type { SettingDefinition, SettingsCatalog } from '../../agent/vscode/settingsCatalog';

const definitions: SettingDefinition[] = [
  { key: 'editor.fontSize', type: 'number', default: 14, description: 'Controls the font size in pixels.', scope: 'language-overridable', minimum: 6, maximum: 100 },
  { key: 'editor.tabSize', type: 'number', default: 4, description: 'Tab size', scope: 'language-overridable' },
  { key: 'editor.wordWrap', type: 'string', default: 'off', description: 'Wrap lines', enum: ['off', 'on'], scope: 'language-overridable' },
  { key: 'window.zoomLevel', type: ['number', 'null'], default: 0, scope: 'application' },
  { key: 'git.enabled', type: 'boolean', default: true, description: 'Git enabled', scope: 'resource', extension: 'vscode.git' },
  { key: 'persephoneBoards.boardFolders', type: 'array', default: [], scope: 'machine', extension: 'andriy-viyatyk.persephone-boards' },
];

interface Fake {
  port: SettingsPort;
  updates: { key: string; value: unknown; target: SettingsTarget; language?: string }[];
  layers: Map<string, InspectResult>;
  info: WorkspaceInfo;
  failWith?: string;
}

function fakePort(info: Partial<WorkspaceInfo> = {}, source: 'schema' | 'package.json' = 'schema'): Fake {
  const catalog: SettingsCatalog = { source, byKey: new Map(definitions.map((definition) => [definition.key, definition])) };
  const layers = new Map<string, InspectResult>();
  const fake: Fake = { updates: [], layers, info: { folders: [], trusted: true, ...info }, port: undefined as unknown as SettingsPort };
  const inspectKey = (key: string): InspectResult => {
    const base = layers.get(key) ?? {};
    const definition = catalog.byKey.get(key);
    return definition ? { defaultValue: definition.default, ...base } : base;
  };
  fake.port = {
    loadCatalog: async () => catalog,
    inspect: (key, language) => {
      const base = inspectKey(key);
      if (language === undefined) {
        return { ...base, languageIds: ['markdown', 'json'] };
      }
      return { defaultLanguageValue: language === 'json' ? 2 : undefined, globalLanguageValue: language === 'markdown' ? base.globalLanguageValue : undefined, workspaceLanguageValue: language === 'markdown' ? base.workspaceLanguageValue : undefined };
    },
    get: (key, language) => {
      const i = inspectKey(key);
      if (language) {
        return i.workspaceLanguageValue ?? i.globalLanguageValue ?? i.workspaceValue ?? i.globalValue ?? i.defaultValue;
      }
      return i.workspaceFolderValue ?? i.workspaceValue ?? i.globalValue ?? i.defaultValue;
    },
    update: async (key, value, target, language) => {
      if (fake.failWith) {
        throw new Error(fake.failWith);
      }
      fake.updates.push({ key, value, target, language });
      const entry = { ...(layers.get(key) ?? {}) };
      const field = language ? (target === 'user' ? 'globalLanguageValue' : 'workspaceLanguageValue') : target === 'user' ? 'globalValue' : 'workspaceValue';
      (entry as any)[field] = value;
      layers.set(key, entry);
    },
    languages: async () => ['markdown', 'json', 'typescript'],
    workspaceInfo: () => fake.info,
  };
  return fake;
}

suite('settingsNode', () => {
  test('detail: value, layers, effectiveFrom, definition, language overrides', async () => {
    const fake = fakePort();
    fake.layers.set('editor.fontSize', { globalValue: 16, workspaceLanguageValue: 18 });
    const node = createSettingsNode({ port: fake.port });
    const detail: any = await node.aiVision.index!('editor.fontSize');
    assert.strictEqual(detail.known, true);
    assert.strictEqual(detail.value, 16);
    assert.strictEqual(detail.effectiveFrom, 'user');
    assert.deepStrictEqual(detail.layers, { default: 14, user: 16 });
    assert.deepStrictEqual(detail.languageOverrides, { markdown: { workspace: 18 } });
    assert.deepStrictEqual(detail.languageDefaults, ['json']);
    assert.strictEqual(detail.definition.type, 'number');
    assert.strictEqual(detail.definition.minimum, 6);
    assert.ok(detail.update.includes('user'));
  });

  test('detail: default only, unknown key with didYouMean, section', async () => {
    const node = createSettingsNode({ port: fakePort().port });
    const index = node.aiVision.index!;
    assert.strictEqual(((await index('editor.tabSize')) as any).effectiveFrom, 'default');
    const unknown: any = await index('editor.fontsize.nope');
    assert.strictEqual(unknown.known, false);
    assert.ok(unknown.didYouMean.includes('editor.fontSize'), JSON.stringify(unknown));
    const section: any = await index('editor');
    assert.strictEqual(section.section, true);
    assert.strictEqual(section.total, 3);
  });

  test('search: ranking, cap, ext filter, catalog note', async () => {
    const node = createSettingsNode({ port: fakePort().port });
    const found: any = await node.search('font size');
    assert.strictEqual(found.items[0].key, 'editor.fontSize');
    assert.strictEqual(found.catalog, 'schema');
    assert.strictEqual(found.note, undefined);
    const exact: any = await node.search('editor.tabSize');
    assert.strictEqual(exact.items[0].key, 'editor.tabSize');
    const capped: any = await node.search('editor', 2);
    assert.strictEqual(capped.shown, 2);
    assert.strictEqual(capped.total, 3);
    assert.ok(capped.note.includes('narrow'));
    assert.strictEqual(((await node.search('ext:vscode.git')) as any).items[0].key, 'git.enabled');
    const fallback: any = await createSettingsNode({ port: fakePort({}, 'package.json').port }).search('tab');
    assert.ok(fallback.note.includes('not available'));
  });

  test('update target matrix', async () => {
    const withFolder = fakePort({ folders: ['C:\\proj'] });
    const node = createSettingsNode({ port: withFolder.port });
    const workspace: any = await node.update('editor.tabSize', 2);
    assert.strictEqual(workspace.target, 'workspace');
    assert.strictEqual(workspace.targetReason, 'a folder is open');
    assert.ok(String(workspace.file).replace(/\\/g, '/').endsWith('proj/.vscode/settings.json'));
    assert.deepStrictEqual([workspace.previous, workspace.previousDefined, workspace.value, workspace.effectiveValue], [null, false, 2, 2]);

    const explicitUser: any = await node.update('editor.tabSize', 3, 'user');
    assert.strictEqual(explicitUser.target, 'user');
    assert.strictEqual(explicitUser.targetReason, 'requested');
    assert.strictEqual(explicitUser.shadowedBy, 'workspace');
    assert.strictEqual(explicitUser.effectiveValue, 2);

    const machine: any = await node.update('persephoneBoards.boardFolders', ['C:\\b']);
    assert.strictEqual(machine.target, 'user');
    assert.ok(machine.targetReason.includes('machine'));
    assert.strictEqual(machine.file, undefined);
    await assert.rejects(async () => node.update('persephoneBoards.boardFolders', [], 'workspace'), /only user settings/);

    const noFolder = createSettingsNode({ port: fakePort().port });
    const user: any = await noFolder.update('editor.tabSize', 2);
    assert.strictEqual(user.target, 'user');
    assert.ok(user.targetReason.includes('no folder'));
    await assert.rejects(async () => noFolder.update('editor.tabSize', 2, 'workspace'), /no folder or workspace is open/);
  });

  test('validation: type, enum, range, union type, unknown key, section, language', async () => {
    const fake = fakePort();
    const node = createSettingsNode({ port: fake.port });
    await assert.rejects(async () => node.update('editor.fontSize', 'abc'), /expected number, got string/);
    await assert.rejects(async () => node.update('editor.fontSize', 2), /below the minimum 6/);
    await assert.rejects(async () => node.update('editor.fontSize', 200), /above the maximum 100/);
    await assert.rejects(async () => node.update('editor.wordWrap', 'sideways'), /must be one of "off", "on"/);
    await assert.rejects(async () => node.update('editor.fontSize', undefined), /"value" is required/);
    await node.update('window.zoomLevel', null);
    await assert.rejects(async () => node.update('window.zoomLevel', 'x'), /number or null/);
    await assert.rejects(async () => node.update('editor.fontsize', 15), /not a registered setting.*Did you mean "editor.fontSize"/);
    await assert.rejects(async () => node.update('editor', 15), /is a section/);
    await assert.rejects(async () => node.update('editor.fontSize', 15, 'user', 'klingon'), /Unknown language id/);
    await assert.rejects(async () => node.update('editor.fontSize', 15, 'folder'), /"target" must be one of/);
    assert.strictEqual(fake.updates.filter((update) => update.key === 'editor.fontSize').length, 0);
  });

  test('a VS Code write error is rethrown with context', async () => {
    const fake = fakePort();
    fake.failWith = 'no workspace is opened';
    await assert.rejects(async () => createSettingsNode({ port: fake.port }).update('editor.tabSize', 2), /Could not write editor.tabSize to user: no workspace is opened/);
  });

  test('the language path passes the language and writes the language layer', async () => {
    const fake = fakePort();
    const node = createSettingsNode({ port: fake.port });
    const out: any = await node.update('editor.tabSize', 3, 'user', 'markdown');
    assert.strictEqual(out.language, 'markdown');
    assert.strictEqual(fake.updates[0].language, 'markdown');
    assert.strictEqual(out.effectiveValue, 3);
  });

  test('reset removes a layer; a layer without a value is a no-op', async () => {
    const fake = fakePort();
    fake.layers.set('editor.tabSize', { globalValue: 8 });
    const node = createSettingsNode({ port: fake.port });
    const removed: any = await node.reset('editor.tabSize');
    assert.strictEqual(removed.removedDefined, true);
    assert.strictEqual(removed.removed, 8);
    assert.strictEqual(fake.updates[0].value, undefined);
    const again: any = await node.reset('editor.tabSize');
    assert.strictEqual(again.removedDefined, false);
    assert.ok(again.note.includes('nothing changed'));
    assert.strictEqual(fake.updates.length, 1);
  });

  test('summarize and members', async () => {
    const node = createSettingsNode({ port: fakePort({ folders: ['x'] }).port });
    assert.deepStrictEqual(await node.aiVision.summarize!(), { kind: 'Settings', catalog: 'schema', total: 6, workspaceOpen: true, trusted: true });
    const members = node.aiVision.members as unknown as { name: string; readOnly?: boolean; caution?: string }[];
    assert.strictEqual(members.find((member) => member.name === 'search')?.readOnly, true);
    for (const name of ['update', 'reset']) {
      assert.ok(members.find((member) => member.name === name)?.caution, name);
    }
  });
});
