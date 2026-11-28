import * as assert from 'assert';
import type { BoardI18nTables } from '../../../i18n/formatMessage';
import { fallbackPersephoneBoot } from '../../../bridge/persephoneBoot';
import { createI18nApi } from '../../../webview/persephone/i18n-api';
import { makeDeps } from './helpers';

function api(locale: string, tables: BoardI18nTables) {
  const { deps } = makeDeps({ boot: { ...fallbackPersephoneBoot('dark'), locale, tables } });
  return createI18nApi(deps).api as {
    locale: { code: string };
    i18n: { t(key: string, params?: Record<string, unknown>): string; has(key: string): boolean };
  };
}

suite('persephone i18n', () => {
  test('lookup order is current, base, default; the first hit wins', () => {
    const { i18n } = api('pt-BR', [{ a: 'cur', only: 'cur only' }, { a: 'base', b: 'base', c: 'base c' }, { a: 'def', b: 'def', c: 'def', d: 'def d' }]);
    assert.strictEqual(i18n.t('a'), 'cur');
    assert.strictEqual(i18n.t('b'), 'base');
    assert.strictEqual(i18n.t('d'), 'def d');
    assert.strictEqual(i18n.t('only'), 'cur only');
  });

  test('a missing key returns the key itself; has() asks all three tables with own-property lookup', () => {
    const { i18n } = api('en', [{}, {}, { known: 'x' }]);
    assert.strictEqual(i18n.t('nope'), 'nope');
    assert.strictEqual(i18n.t('toString'), 'toString');
    assert.ok(i18n.has('known'));
    assert.ok(!i18n.has('nope'));
    assert.ok(!i18n.has('constructor'));
  });

  test('plural objects pick a category from params.count, else other', () => {
    const { i18n } = api('en', [{}, {}, { files: { one: '{count} file', other: '{count} files' } }]);
    assert.strictEqual(i18n.t('files', { count: 1 }), '1 file');
    assert.strictEqual(i18n.t('files', { count: 5 }), '5 files');
    assert.strictEqual(i18n.t('files'), '{count} files');
    assert.strictEqual(i18n.t('files', { count: '1' }), '1 files');
  });

  test('a locale with its own plural rules (Ukrainian few/many)', () => {
    const { i18n } = api('uk', [{}, {}, { n: { one: '{count} one', few: '{count} few', many: '{count} many', other: '{count} other' } }]);
    assert.strictEqual(i18n.t('n', { count: 1 }), '1 one');
    assert.strictEqual(i18n.t('n', { count: 3 }), '3 few');
    assert.strictEqual(i18n.t('n', { count: 5 }), '5 many');
  });

  test('{name} placeholders, including dotted names; a missing param keeps the placeholder', () => {
    const { i18n } = api('en', [{}, {}, { hi: 'Hello {user.name}, {n} new; {missing} {nul}' }]);
    assert.strictEqual(i18n.t('hi', { 'user.name': 'Ann', n: 3, nul: null }), 'Hello Ann, 3 new; {missing} {nul}');
    assert.strictEqual(i18n.t('hi'), 'Hello {user.name}, {n} new; {missing} {nul}');
  });

  test('an invalid locale code falls back to English plural rules and does not throw', () => {
    const { i18n, locale } = api('not a locale!!', [{}, {}, { f: { one: 'one', other: 'many' } }]);
    assert.strictEqual(i18n.t('f', { count: 1 }), 'one');
    assert.strictEqual(i18n.t('f', { count: 2 }), 'many');
    assert.strictEqual(locale.code, 'not a locale!!');
  });

  test('locale is a frozen { code }', () => {
    const { locale } = api('de', [{}, {}, {}]);
    assert.deepStrictEqual(locale, { code: 'de' });
    assert.ok(Object.isFrozen(locale));
  });
});
