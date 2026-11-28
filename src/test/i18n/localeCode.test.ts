import * as assert from 'assert';
import { baseLocaleCode, normalizeLocaleCode } from '../../i18n/localeCode';

suite('localeCode', () => {
  test('primary subtag lower-case, 2-letter region upper-case, others lower-case', () => {
    assert.strictEqual(normalizeLocaleCode('pt-br'), 'pt-BR');
    assert.strictEqual(normalizeLocaleCode('EN'), 'en');
    assert.strictEqual(normalizeLocaleCode('zh-cn'), 'zh-CN');
    assert.strictEqual(normalizeLocaleCode('zh-TW'), 'zh-TW');
    assert.strictEqual(normalizeLocaleCode('zh-Hans-CN'), 'zh-hans-CN');
    assert.strictEqual(normalizeLocaleCode('de'), 'de');
  });

  test('underscores read as dashes and whitespace is trimmed', () => {
    assert.strictEqual(normalizeLocaleCode(' pt_br '), 'pt-BR');
  });

  test('base is the text before the first dash', () => {
    assert.strictEqual(baseLocaleCode('pt-BR'), 'pt');
    assert.strictEqual(baseLocaleCode('en'), 'en');
    assert.strictEqual(baseLocaleCode('zh-hans-CN'), 'zh');
  });
});
