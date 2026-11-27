import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  effectiveValue,
  normalizeBoardSettings,
  validateSettingValue,
  type BoardSettingDeclaration,
} from '../../board/boardSettings';

const decl = (extra: Record<string, unknown> = {}): unknown => ({ id: 'a', type: 'string', default: 'x', ...extra });
const one = (extra: Record<string, unknown> = {}) => normalizeBoardSettings([decl(extra)]);
const fields = (result: { issues: { field: string }[] }): string[] => result.issues.map((issue) => issue.field);

suite('boardSettings normalization', () => {
  test('valid declarations get label fallback, trimmed text and keep order', () => {
    const result = normalizeBoardSettings([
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
    assert.deepStrictEqual(normalizeBoardSettings('x'), { declarations: [], issues: [{ field: 'settings', message: '"settings" should be an array; ignored.' }] });
    assert.deepStrictEqual(normalizeBoardSettings(undefined), { declarations: [], issues: [] });
    const result = normalizeBoardSettings([null, 3, [], decl()]);
    assert.strictEqual(result.declarations.length, 1);
    assert.deepStrictEqual(fields(result), ['settings', 'settings', 'settings']);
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
    const result = normalizeBoardSettings([decl({ default: 'first' }), decl({ default: 'second' })]);
    assert.deepStrictEqual(result.declarations.map((d) => d.default), ['first']);
    assert.deepStrictEqual(fields(result), ['settings.a']);
  });

  test('type and default must match; there is no implicit default', () => {
    const bads = [
      { type: 'enum' },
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

  test('options: trimmed, deduplicated, typed; default must be a member', () => {
    const ok = one({ default: 'b', options: [' a ', 'b', 'b', '', 3] });
    assert.deepStrictEqual(ok.declarations[0].options, ['a', 'b']);
    assert.deepStrictEqual(fields(ok), ['settings.a']);
    const numbers = one({ type: 'number', default: 2, options: [1, 2, NaN, '3'] });
    assert.deepStrictEqual(numbers.declarations[0].options, [1, 2]);
    assert.strictEqual(numbers.issues.length, 1);
    assert.strictEqual(one({ default: 'z', options: ['a'] }).declarations.length, 0);
    const none = one({ options: [3, ''] });
    assert.strictEqual(none.declarations[0].options, undefined);
    assert.ok(none.issues.length >= 1);
    const notArray = one({ options: 'a' });
    assert.strictEqual(notArray.declarations[0].options, undefined);
    assert.strictEqual(notArray.issues.length, 1);
    const bool = one({ type: 'boolean', default: true, options: [true] });
    assert.strictEqual(bool.declarations[0].options, undefined);
    assert.strictEqual(bool.issues.length, 1);
    const many = one({ default: 'o0', options: Array.from({ length: 150 }, (_, i) => `o${i}`) });
    assert.strictEqual(many.declarations[0].options?.length, 100);
    assert.strictEqual(many.issues.length, 1);
  });

  test('secret rules', () => {
    assert.strictEqual(one({ secret: true, default: '' }).declarations[0].secret, true);
    const withDefault = one({ secret: true, default: 'hunter2' });
    assert.strictEqual(withDefault.declarations[0].default, '');
    assert.strictEqual(withDefault.issues.length, 1);
    assert.ok(!JSON.stringify(withDefault.declarations).includes('hunter2'));
    const withOptions = one({ secret: true, default: '', options: ['a'] });
    assert.strictEqual(withOptions.declarations[0].options, undefined);
    assert.strictEqual(withOptions.issues.length, 1);
    const notString = one({ type: 'number', default: 1, secret: true });
    assert.strictEqual(notString.declarations[0].secret, undefined);
    assert.strictEqual(notString.issues.length, 1);
    assert.strictEqual(one({ secret: false }).declarations[0].secret, undefined);
  });

  test('at most 50 settings', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, type: 'boolean', default: true }));
    const result = normalizeBoardSettings(many);
    assert.strictEqual(result.declarations.length, 50);
    assert.deepStrictEqual(fields(result), ['settings']);
  });

  test('the real Persephone claude-agent settings: only the enum one is dropped', () => {
    const file = path.resolve(__dirname, '../../../test-fixtures/manifests/claude-agent.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as { settings: unknown };
    const result = normalizeBoardSettings(manifest.settings);
    assert.strictEqual(result.declarations.length, 6);
    assert.deepStrictEqual(fields(result), ['settings.cross-board-permission-ceiling']);
  });
});

suite('boardSettings values', () => {
  const choice = normalizeBoardSettings([decl({ id: 'c', default: 'b', options: ['a', 'b'] })]).declarations[0];
  const num = normalizeBoardSettings([{ id: 'n', type: 'number', default: 3 }]).declarations[0];
  const flag = normalizeBoardSettings([{ id: 'f', type: 'boolean', default: true }]).declarations[0];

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
    assert.ok(validateSettingValue(choice, 'a').ok);
    const secret = normalizeBoardSettings([{ id: 's', type: 'string', default: '', secret: true }]).declarations[0];
    assert.strictEqual(failure(secret, 'x'.repeat(8 * 1024 + 1)).code, 'limit-exceeded');
    assert.ok(validateSettingValue(secret, 'x'.repeat(8 * 1024)).ok);
    const plain = normalizeBoardSettings([decl()]).declarations[0];
    assert.strictEqual(failure(plain, 'x'.repeat(64 * 1024 + 1)).code, 'limit-exceeded');
    assert.ok(validateSettingValue(plain, 'x'.repeat(64 * 1024)).ok);
  });
});
