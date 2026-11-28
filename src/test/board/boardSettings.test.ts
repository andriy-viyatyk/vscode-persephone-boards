import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  effectiveValue,
  normalizeBoardSettings,
  validateSettingValue,
  type BoardSettingDeclaration,
  type BoardSettingsContext,
} from '../../board/boardSettings';

const IDENTITY: BoardSettingsContext = { author: 'me', name: 'board', minBridgeVersion: '1.67.0' };
const decl = (extra: Record<string, unknown> = {}): unknown => ({ id: 'a', type: 'string', default: 'x', ...extra });
const many = (raw: unknown, context: BoardSettingsContext = IDENTITY) => normalizeBoardSettings(raw, context);
const one = (extra: Record<string, unknown> = {}, context: BoardSettingsContext = IDENTITY) => many([decl(extra)], context);
const fields = (result: { issues: { field: string }[] }): string[] => result.issues.map((issue) => issue.field);
const messages = (result: { issues: { message: string }[] }): string[] => result.issues.map((issue) => issue.message);

suite('boardSettings normalization', () => {
  test('valid declarations get label fallback, trimmed text and keep order', () => {
    const result = many([
      { id: ' showCost ', type: 'boolean', default: false, label: ' Show cost ', description: ' d ' },
      { id: 'claude-executable', type: 'string', default: '' },
      { id: 'n', type: 'number', default: 0 },
    ]);
    assert.deepStrictEqual(result.issues, []);
    assert.deepStrictEqual(result.declarations, [
      { id: 'showCost', type: 'boolean', default: false, label: 'Show cost', description: 'd' },
      { id: 'claude-executable', type: 'string', default: '', label: 'claude-executable' },
      { id: 'n', type: 'number', default: 0, label: 'n' },
    ]);
  });

  test('not an array / entry not an object', () => {
    assert.deepStrictEqual(many('x'), { declarations: [], issues: [{ field: 'settings', message: '"settings" should be an array; ignored.' }] });
    assert.deepStrictEqual(many(undefined), { declarations: [], issues: [] });
    const result = many([null, 3, [], decl()]);
    assert.strictEqual(result.declarations.length, 1);
    assert.deepStrictEqual(fields(result), ['settings', 'settings', 'settings']);
  });

  test('identity precondition: author and name must both be non-empty; absent settings is not an error', () => {
    const raw = [decl()];
    assert.deepStrictEqual(many(raw, {}), {
      declarations: [],
      issues: [{ field: 'settings', message: 'Board settings require a stable board identity; missing author and name.' }],
    });
    assert.deepStrictEqual(messages(many(raw, { name: 'n' })), ['Board settings require a stable board identity; missing author.']);
    assert.deepStrictEqual(messages(many(raw, { author: 'a' })), ['Board settings require a stable board identity; missing name.']);
    assert.deepStrictEqual(messages(many(raw, { author: ' ', name: ' ' })), ['Board settings require a stable board identity; missing author and name.']);
    assert.strictEqual(many(raw, { author: ' a ', name: ' n ' }).declarations.length, 1);
    assert.deepStrictEqual(many(undefined, {}), { declarations: [], issues: [] });
  });

  test('id pattern', () => {
    for (const id of ['showCost', 'claude-executable', 'a.b_c', 'constructor', 'A'.repeat(64)]) {
      assert.strictEqual(one({ id }).declarations.length, 1, id);
    }
    for (const id of ['__proto__', 'a|b', 'a::b', '', ' ', 'a b', 'A'.repeat(65), '-a', 5, undefined]) {
      const result = one({ id });
      assert.strictEqual(result.declarations.length, 0, String(id));
      assert.strictEqual(result.issues[0].field, 'settings');
    }
  });

  test('duplicate id: first wins', () => {
    const result = many([decl({ default: 'first' }), decl({ default: 'second' })]);
    assert.deepStrictEqual(result.declarations.map((d) => d.default), ['first']);
    assert.deepStrictEqual(fields(result), ['settings.a']);
  });

  test('type and default must match; there is no implicit default', () => {
    const bads = [
      { type: 'object' },
      { type: undefined },
      { default: undefined },
      { default: 5 },
      { type: 'number', default: '5' },
      { type: 'number', default: NaN },
      { type: 'number', default: Infinity },
      { type: 'boolean', default: 'true' },
    ];
    for (const bad of bads) {
      const result = one(bad);
      assert.strictEqual(result.declarations.length, 0, JSON.stringify(bad));
      assert.deepStrictEqual(fields(result), ['settings.a']);
    }
    for (const good of [{ type: 'number', default: 0 }, { type: 'boolean', default: false }, { default: '' }]) {
      assert.strictEqual(one(good).declarations.length, 1);
    }
    assert.strictEqual(one({ default: 'x'.repeat(4097) }).declarations.length, 0);
    assert.strictEqual(one({ default: 'x'.repeat(4096) }).declarations.length, 1);
  });

  test('label and description fall back or are cut', () => {
    for (const label of [undefined, '', '  ', 5]) {
      assert.strictEqual(one({ label }).declarations[0].label, 'a');
      assert.deepStrictEqual(one({ label }).issues, []);
    }
    const long = one({ label: 'l'.repeat(300), description: 'd'.repeat(2000) }).declarations[0];
    assert.strictEqual(long.label.length, 200);
    assert.strictEqual(long.description?.length, 1000);
    assert.strictEqual(one({ description: '' }).declarations[0].description, undefined);
    assert.strictEqual(one({ description: 4 }).declarations[0].description, undefined);
  });

  test('enum: options required, trimmed and de-duplicated; the default must be one of them', () => {
    const ok = one({ type: 'enum', default: 'b', options: [' a ', 'b', 'b', '', 3] });
    assert.deepStrictEqual(ok.issues, []);
    assert.deepStrictEqual(ok.declarations[0].options, [{ value: 'a' }, { value: 'b' }]);
    assert.strictEqual(ok.declarations[0].type, 'enum');
    for (const bad of [
      { type: 'enum', default: 'a' },
      { type: 'enum', default: 'a', options: [] },
      { type: 'enum', default: 'a', options: [1, ''] },
      { type: 'enum', default: 'a', options: 'a' },
      { type: 'enum', default: 'z', options: ['a'] },
      { type: 'enum', default: 3, options: ['a'] },
    ]) {
      const result = one(bad);
      assert.strictEqual(result.declarations.length, 0, JSON.stringify(bad));
      assert.deepStrictEqual(fields(result), ['settings.a']);
    }
    const capped = one({ type: 'enum', default: 'o0', options: Array.from({ length: 150 }, (_, i) => `o${i}`) });
    assert.strictEqual(capped.declarations[0].options?.length, 100);
    assert.strictEqual(capped.issues.length, 1);
  });

  test('multiselect: string only, options required, default tokens must be options, value is a comma string', () => {
    const ok = one({ format: 'multiselect', default: 'a, c', options: ['a', { value: ' b ', label: ' Bee ' }, { value: 'c' }] });
    assert.deepStrictEqual(ok.issues, []);
    assert.deepStrictEqual(ok.declarations[0].options, [{ value: 'a' }, { value: 'b', label: 'Bee' }, { value: 'c' }]);
    assert.strictEqual(ok.declarations[0].format, 'multiselect');
    assert.strictEqual(one({ format: 'multiselect', default: '', options: ['a'] }).declarations.length, 1);
    for (const bad of [
      { format: 'multiselect', default: '' },
      { format: 'multiselect', default: '', options: [] },
      { format: 'multiselect', default: 'z', options: ['a'] },
      { format: 'multiselect', default: '', options: ['a', ' a '] },
      { format: 'multiselect', default: '', options: [''] },
      { format: 'multiselect', default: '', options: [{ value: 'a', label: ' ' }] },
      { format: 'multiselect', default: '', options: [{ value: 3 }] },
      { format: 'multiselect', default: '', options: [7] },
      { format: 'multiselect', type: 'number', default: 1, options: ['a'] },
      { format: 'multiselect', type: 'boolean', default: true, options: ['a'] },
    ]) {
      const result = one(bad);
      assert.strictEqual(result.declarations.length, 0, JSON.stringify(bad));
      assert.deepStrictEqual(fields(result), ['settings.a'], JSON.stringify(bad));
    }
  });

  test('format is kept trimmed for any type; multiline and multiselect warn below their version floors', () => {
    const folder = one({ format: ' folderPath ' });
    assert.strictEqual(folder.declarations[0].format, 'folderPath');
    assert.deepStrictEqual(folder.issues, []);
    assert.strictEqual(one({ format: '  ' }).declarations[0].format, undefined);
    assert.strictEqual(one({ type: 'number', default: 1, format: 'whatever' }).declarations[0].format, 'whatever');
    assert.deepStrictEqual(one({ format: 'multiline' }, IDENTITY).issues, []);
    assert.deepStrictEqual(messages(one({ format: 'multiline' }, { ...IDENTITY, minBridgeVersion: '1.41.0' })), [
      '"format" multiline needs minBridgeVersion 1.42.0 to stay portable.',
    ]);
    assert.deepStrictEqual(messages(one({ format: 'multiselect', default: '', options: ['a'] }, { ...IDENTITY, minBridgeVersion: undefined })), [
      '"format" multiselect needs minBridgeVersion 1.43.0 to stay portable.',
    ]);
    assert.deepStrictEqual(one({ format: 'multiline' }, { ...IDENTITY, minBridgeVersion: '1.42.0' }).issues, []);
  });

  test('options on string / number / boolean are ignored with a warning', () => {
    for (const extra of [
      { default: 'a', options: ['a', 'b'] },
      { type: 'number', default: 2, options: [1, 2] },
      { type: 'boolean', default: true, options: [true] },
    ]) {
      const result = one(extra);
      assert.strictEqual(result.declarations.length, 1);
      assert.strictEqual(result.declarations[0].options, undefined);
      assert.deepStrictEqual(messages(result), ['"options" only applies to enum and multiselect settings; use type "enum".']);
    }
  });

  test('secret: true drops the whole entry with a warning', () => {
    const result = one({ secret: true, default: '' });
    assert.deepStrictEqual(result.declarations, []);
    assert.deepStrictEqual(fields(result), ['settings.a']);
    assert.match(result.issues[0].message, /"secret" settings are not supported; use persephone\.var for secrets\. This setting is ignored\./);
    const withDefault = one({ secret: true, default: 'hunter2' });
    assert.ok(!JSON.stringify(withDefault.declarations).includes('hunter2'));
    assert.strictEqual(one({ secret: false }).declarations.length, 1);
  });

  test('at most 50 settings', () => {
    const lots = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, type: 'boolean', default: true }));
    const result = many(lots);
    assert.strictEqual(result.declarations.length, 50);
    assert.deepStrictEqual(fields(result), ['settings']);
  });

  test('the real Persephone claude-agent settings all load, the enum included', () => {
    const file = path.resolve(__dirname, '../../../test-fixtures/manifests/claude-agent.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as { settings: unknown; author: string; name: string; minBridgeVersion?: string };
    const result = many(manifest.settings, { author: manifest.author, name: manifest.name, minBridgeVersion: manifest.minBridgeVersion });
    assert.strictEqual(result.declarations.length, 7);
    assert.ok(result.declarations.some((declaration) => declaration.type === 'enum'));
    assert.deepStrictEqual(result.issues, []);
  });
});

suite('boardSettings values', () => {
  const choice = many([decl({ id: 'c', type: 'enum', default: 'b', options: ['a', 'b'] })]).declarations[0];
  const tags = many([decl({ id: 't', format: 'multiselect', default: 'a', options: ['a', 'b', 'c'] })]).declarations[0];
  const num = many([{ id: 'n', type: 'number', default: 3 }]).declarations[0];
  const flag = many([{ id: 'f', type: 'boolean', default: true }]).declarations[0];

  test('effectiveValue falls back to the default for a missing, mistyped or out-of-options value', () => {
    assert.strictEqual(effectiveValue(num, 7), 7);
    assert.strictEqual(effectiveValue(num, 0), 0);
    for (const bad of [undefined, '5', NaN, Infinity, null, {}, true]) {
      assert.strictEqual(effectiveValue(num, bad), 3, String(bad));
    }
    assert.strictEqual(effectiveValue(flag, false), false);
    assert.strictEqual(effectiveValue(flag, 'false'), true);
    assert.strictEqual(effectiveValue(choice, 'a'), 'a');
    assert.strictEqual(effectiveValue(choice, 'z'), 'b');
    assert.strictEqual(effectiveValue(choice, 5), 'b');
  });

  test('multiselect: a stored value with an unknown token falls back to the default; "" is a valid empty selection', () => {
    assert.strictEqual(effectiveValue(tags, 'b,c'), 'b,c');
    assert.strictEqual(effectiveValue(tags, ''), '');
    assert.strictEqual(effectiveValue(tags, 'a,zzz'), 'a');
    assert.strictEqual(effectiveValue(tags, 7), 'a');
  });

  test('validateSettingValue', () => {
    const failure = (declaration: BoardSettingDeclaration, value: unknown) => {
      const check = validateSettingValue(declaration, value);
      assert.ok(!check.ok);
      return check as Extract<typeof check, { ok: false }>;
    };
    assert.deepStrictEqual(validateSettingValue(num, 4), { ok: true, value: 4 });
    assert.strictEqual(failure(num, '4').code, 'invalid-params');
    assert.match(failure(num, NaN).message, /"n".*finite number/);
    assert.strictEqual(failure(flag, 1).code, 'invalid-params');
    assert.strictEqual(failure(choice, 'z').code, 'invalid-params');
    assert.match(failure(choice, 'z').message, /one of/);
    assert.strictEqual(failure(choice, 3).code, 'invalid-params');
    assert.ok(validateSettingValue(choice, 'a').ok);
    assert.ok(validateSettingValue(tags, 'a,b').ok);
    assert.ok(validateSettingValue(tags, '').ok);
    assert.strictEqual(failure(tags, 'a,z').code, 'invalid-params');
    assert.match(failure(tags, 'a,z').message, /comma-separated list of/);
    const plain = many([decl()]).declarations[0];
    assert.strictEqual(failure(plain, 'x'.repeat(64 * 1024 + 1)).code, 'limit-exceeded');
    assert.ok(validateSettingValue(plain, 'x'.repeat(64 * 1024)).ok);
  });
});
