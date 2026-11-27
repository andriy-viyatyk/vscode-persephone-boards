import * as assert from 'assert';
import { catalogFromPackageJson, parseSettingsSchema } from '../../agent/vscode/settingsCatalog';

const schema = {
  properties: {
    'editor.fontSize': { $ref: '#/$defs/_1' },
    'files.autoSave': {
      type: 'string',
      enum: ['off', 'afterDelay'],
      markdownEnumDescriptions: ['No auto save', 'Save after `#files.autoSaveDelay#`'],
      markdownDescription: 'Controls auto save. See `#files.autoSaveDelay#`.',
      default: 'off',
      scope: 6,
    },
    'git.enabled': { type: 'boolean', default: true, description: 'Git on', scope: 5, source: { id: 'vscode.git', displayName: 'Git' } },
    'old.thing': { type: 'number', deprecationMessage: 'Use new.thing', minimum: 1, maximum: 9 },
    '[markdown]': { type: 'object' },
  },
  $defs: { _1: { type: 'number', default: 14, description: 'Font size', scope: 6, minimum: 6, maximum: 100 } },
};

suite('settingsCatalog', () => {
  test('parseSettingsSchema resolves $ref, scope numbers, markdown, source; skips [lang] blocks', () => {
    const catalog = parseSettingsSchema(schema)!;
    assert.strictEqual(catalog.source, 'schema');
    assert.strictEqual(catalog.byKey.has('[markdown]'), false);
    assert.deepStrictEqual(catalog.byKey.get('editor.fontSize'), {
      key: 'editor.fontSize',
      type: 'number',
      default: 14,
      description: 'Font size',
      scope: 'language-overridable',
      minimum: 6,
      maximum: 100,
    });
    const autoSave = catalog.byKey.get('files.autoSave')!;
    assert.strictEqual(autoSave.description, 'Controls auto save. See `files.autoSaveDelay`.');
    assert.deepStrictEqual(autoSave.enum, ['off', 'afterDelay']);
    assert.strictEqual(autoSave.enumDescriptions?.[1], 'Save after `files.autoSaveDelay`');
    assert.strictEqual(catalog.byKey.get('git.enabled')?.extension, 'vscode.git');
    assert.strictEqual(catalog.byKey.get('git.enabled')?.scope, 'resource');
    assert.strictEqual(catalog.byKey.get('old.thing')?.deprecated, 'Use new.thing');
  });

  test('a corrupt schema is rejected', () => {
    assert.strictEqual(parseSettingsSchema(null), undefined);
    assert.strictEqual(parseSettingsSchema({ properties: 5 }), undefined);
    assert.strictEqual(parseSettingsSchema({ properties: {} }), undefined);
  });

  test('catalogFromPackageJson: object and array configuration, core keys from the configuration tree', () => {
    const catalog = catalogFromPackageJson(
      [
        { id: 'a.one', packageJSON: { contributes: { configuration: { properties: { 'one.x': { type: 'string', default: 'v', scope: 'machine', description: 'X' } } } } } },
        { id: 'b.two', packageJSON: { contributes: { configuration: [{ properties: { 'two.y': { type: 'number' } } }, { properties: { 'two.z': { type: 'boolean' } } }] } } },
        { id: 'c.none', packageJSON: {} },
      ],
      { editor: { fontSize: 14, tabSize: 4 }, one: { x: 'ignored' }, get: () => 1 },
    );
    assert.strictEqual(catalog.source, 'package.json');
    assert.deepStrictEqual(catalog.byKey.get('one.x'), { key: 'one.x', type: 'string', default: 'v', scope: 'machine', description: 'X', extension: 'a.one' });
    assert.ok(catalog.byKey.has('two.y') && catalog.byKey.has('two.z'));
    assert.deepStrictEqual(catalog.byKey.get('editor.fontSize'), { key: 'editor.fontSize', default: 14 });
    assert.strictEqual(catalog.byKey.has('get'), false);
  });
});
