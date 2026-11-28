import * as assert from 'assert';
import { normalizeBoardLanguages, normalizeBoardRelativePath } from '../../board/boardLanguages';
import {
  hasSamePlaceholders,
  messagePlaceholders,
  packCodesFor,
  parseBoardLanguagePack,
  parsePackMessage,
  validateBoardTranslationPack,
} from '../../i18n/boardLanguagePack';
import { formatMessage } from '../../i18n/formatMessage';

suite('boardLanguagePack', () => {
  test('parse: strings, plural objects, and warnings for the rest', () => {
    const pack = parseBoardLanguagePack(
      JSON.stringify({
        messages: {
          a: 'A {x}',
          plural: { one: '{count} item', other: '{count} items' },
          '  ': 'blank key',
          bad: 5,
          badPlural: { one: 'x', weird: 'y' },
          emptyPlural: {},
          'manifest.name': 'My board',
          'manifest.description': 'has {placeholder}',
          'manifest.': 'no name',
          'manifest.num': 1,
        },
      }),
      'en',
    );
    assert.deepStrictEqual(Object.keys(pack.messages).sort(), ['a', 'manifest.name', 'plural']);
    assert.deepStrictEqual(pack.warnings, [
      'en.json: invalid empty message key; ignored.',
      'en.json: invalid message bad; ignored.',
      'en.json: invalid message badPlural; ignored.',
      'en.json: invalid message emptyPlural; ignored.',
      'en.json: invalid manifest entry manifest.description; expected a plain string without placeholders.',
      'en.json: invalid manifest entry manifest.; expected a plain string without placeholders.',
      'en.json: invalid manifest entry manifest.num; expected a plain string without placeholders.',
    ]);
  });

  test('parse: unusable files give an empty pack and one warning', () => {
    assert.deepStrictEqual(parseBoardLanguagePack('{nope', 'de'), { messages: {}, warnings: ['de.json: malformed JSON; pack ignored.'] });
    assert.deepStrictEqual(parseBoardLanguagePack('[1]', 'de').warnings, ['de.json: expected a pack object; pack ignored.']);
    assert.deepStrictEqual(parseBoardLanguagePack('{"messages": []}', 'de').warnings, ['de.json: expected a messages object; pack ignored.']);
    assert.deepStrictEqual(parseBoardLanguagePack('{}', 'de').warnings, ['de.json: expected a messages object; pack ignored.']);
  });

  test('a __proto__ key becomes an own message, never a prototype change', () => {
    const pack = parseBoardLanguagePack('{"messages":{"__proto__":"x"}}', 'en');
    assert.ok(Object.prototype.hasOwnProperty.call(pack.messages, '__proto__'));
    assert.strictEqual(Object.getPrototypeOf(pack.messages), Object.prototype);
  });

  test('placeholders and plural messages', () => {
    assert.deepStrictEqual(messagePlaceholders('{b} and {a.c} and {b}'), ['a.c', 'b', 'b']);
    assert.ok(hasSamePlaceholders('Hola {name}', 'Hello {name}'));
    assert.ok(!hasSamePlaceholders('Hola {nombre}', 'Hello {name}'));
    assert.ok(hasSamePlaceholders({ one: '{count} a', other: '{count} b' }, { other: '{count} files' }));
    assert.ok(!hasSamePlaceholders({ one: 'one', other: '{count} b' }, { other: '{count} files' }));
    assert.strictEqual(parsePackMessage('x'), 'x');
    assert.strictEqual(parsePackMessage([]), undefined);
    assert.strictEqual(parsePackMessage({ other: 1 }), undefined);
  });

  test('a translation pack loses unknown keys and placeholder mismatches; manifest.* always stays', () => {
    const defaults = parseBoardLanguagePack({ messages: { a: 'A {x}', b: 'B' } }, 'en').messages;
    const pack = parseBoardLanguagePack({ messages: { a: 'A {y}', b: 'Bb', extra: 'E', 'manifest.name': 'Nome' } }, 'pt');
    const validated = validateBoardTranslationPack('pt', pack, defaults);
    assert.deepStrictEqual(validated.messages, { b: 'Bb', 'manifest.name': 'Nome' });
    assert.deepStrictEqual(validated.warnings, ['pt.json: placeholder mismatch for a; ignored.', 'pt.json: unknown key extra; ignored.']);
  });

  test('pack codes: active, base, default, without duplicates', () => {
    assert.deepStrictEqual(packCodesFor('pt-BR', 'en'), ['pt-BR', 'pt', 'en']);
    assert.deepStrictEqual(packCodesFor('de', 'en'), ['de', 'en']);
    assert.deepStrictEqual(packCodesFor('en', 'en'), ['en']);
    assert.deepStrictEqual(packCodesFor('pt-BR', 'pt'), ['pt-BR', 'pt']);
  });

  test('formatMessage: plural category, fallback to other, placeholders', () => {
    const select = (count: number): Intl.LDMLPluralRule => (count === 1 ? 'one' : 'other');
    assert.strictEqual(formatMessage({ one: 'one {count}', other: 'many {count}' }, { count: 1 }, select), 'one 1');
    assert.strictEqual(formatMessage({ other: 'many {count}' }, { count: 1 }, select), 'many 1');
    assert.strictEqual(formatMessage({ one: 'only one' }, { count: 5 }, select), undefined);
    assert.strictEqual(formatMessage(undefined, undefined, select), undefined);
  });
});

suite('board languages declaration', () => {
  test('defaults and canonicalisation', () => {
    assert.deepStrictEqual(normalizeBoardLanguages({}), { folder: 'lang', default: 'en' });
    assert.deepStrictEqual(normalizeBoardLanguages({ folder: 'i18n/packs/', default: 'pt-br' }), { folder: 'i18n/packs', default: 'pt-BR' });
    assert.deepStrictEqual(normalizeBoardLanguages({ folder: '.\\lang' }), { folder: 'lang', default: 'en' });
  });

  test('malformed declarations give undefined', () => {
    for (const bad of [undefined, null, 'lang', [], { folder: '../x' }, { folder: '/abs' }, { folder: 'C:\\x' }, { folder: '' }, { folder: 5 }, { default: 'e' }, { default: 7 }, { default: 'en us' }]) {
      assert.strictEqual(normalizeBoardLanguages(bad), undefined, JSON.stringify(bad));
    }
  });

  test('relative path rules', () => {
    assert.strictEqual(normalizeBoardRelativePath(' a/b '), 'a/b');
    assert.strictEqual(normalizeBoardRelativePath('a//b'), null);
    assert.strictEqual(normalizeBoardRelativePath('a/./b'), null);
    assert.strictEqual(normalizeBoardRelativePath('a/../b'), null);
  });
});
