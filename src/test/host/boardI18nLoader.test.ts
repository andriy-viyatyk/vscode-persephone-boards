import * as assert from 'assert';
import { MAX_TABLES_BYTES, loadBoardI18n, type BoardPackReader, type PackRead } from '../../host/boardI18nLoader';

function reader(files: Record<string, PackRead | object | string>): BoardPackReader & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async read(folder, code) {
      reads.push(`${folder}/${code}`);
      const file = files[`${folder}/${code}`];
      if (file === undefined) {
        return { kind: 'missing' };
      }
      if (typeof file === 'string') {
        return { kind: 'ok', text: file };
      }
      if ('kind' in file) {
        return file as PackRead;
      }
      return { kind: 'ok', text: JSON.stringify(file) };
    },
  };
}

const pack = (messages: Record<string, unknown>) => ({ messages });

suite('loadBoardI18n', () => {
  test('no languages declaration: three empty tables, nothing read', async () => {
    const files = reader({});
    for (const languages of [undefined, null, 'x', { folder: '../up' }]) {
      assert.deepStrictEqual(await loadBoardI18n({ locale: 'pt-BR', languages, reader: files }), { tables: [{}, {}, {}], warnings: [] });
    }
    assert.deepStrictEqual(files.reads, []);
  });

  test('loads the active code, its base and the default, in that table order', async () => {
    const files = reader({
      'lang/en': pack({ hi: 'Hello {name}', only: 'Only default' }),
      'lang/pt': pack({ hi: 'Ola {name}' }),
      'lang/pt-BR': pack({ hi: 'Oi {name}' }),
    });
    const loaded = await loadBoardI18n({ locale: 'pt-BR', languages: {}, reader: files });
    assert.deepStrictEqual(files.reads, ['lang/pt-BR', 'lang/pt', 'lang/en']);
    assert.deepStrictEqual(loaded.tables, [{ hi: 'Oi {name}' }, { hi: 'Ola {name}' }, { hi: 'Hello {name}', only: 'Only default' }]);
    assert.deepStrictEqual(loaded.warnings, []);
  });

  test('dedup: a base equal to the active code, or a code equal to the default, is read once and not carried twice', async () => {
    const files = reader({ 'lang/en': pack({ a: 'A' }), 'lang/de': pack({ a: 'Ah' }) });
    const german = await loadBoardI18n({ locale: 'de', languages: {}, reader: files });
    assert.deepStrictEqual(files.reads, ['lang/de', 'lang/en']);
    assert.deepStrictEqual(german.tables, [{ a: 'Ah' }, {}, { a: 'A' }]);
    const english = await loadBoardI18n({ locale: 'en', languages: {}, reader: reader({ 'lang/en': pack({ a: 'A' }) }) });
    assert.deepStrictEqual(english.tables, [{}, {}, { a: 'A' }]);
  });

  test('a custom folder and default code', async () => {
    const files = reader({ 'i18n/pt': pack({ a: 'Pt' }), 'i18n/fr': pack({ a: 'Fr' }) });
    const loaded = await loadBoardI18n({ locale: 'fr', languages: { folder: 'i18n', default: 'pt' }, reader: files });
    assert.deepStrictEqual(loaded.tables, [{ a: 'Fr' }, {}, { a: 'Pt' }]);
  });

  test('a missing default pack warns; a missing non-default pack does not', async () => {
    const loaded = await loadBoardI18n({ locale: 'de', languages: {}, reader: reader({ 'lang/de': pack({ a: 'A' }) }) });
    assert.deepStrictEqual(loaded.warnings, ['Board language pack en.json is missing or unreadable.', 'de.json: unknown key a; ignored.']);
    const quiet = await loadBoardI18n({ locale: 'de', languages: {}, reader: reader({ 'lang/en': pack({ a: 'A' }) }) });
    assert.deepStrictEqual(quiet.warnings, []);
  });

  test('non-default packs lose unknown keys and placeholder mismatches, with warnings; manifest.* stays', async () => {
    const files = reader({
      'lang/en': pack({ a: 'A {x}' }),
      'lang/de': pack({ a: 'A {y}', extra: 'E', 'manifest.name': 'Name' }),
    });
    const loaded = await loadBoardI18n({ locale: 'de', languages: {}, reader: files });
    assert.deepStrictEqual(loaded.tables[0], { 'manifest.name': 'Name' });
    assert.deepStrictEqual(loaded.warnings, ['de.json: placeholder mismatch for a; ignored.', 'de.json: unknown key extra; ignored.']);
  });

  test('malformed JSON warns and yields an empty table', async () => {
    const loaded = await loadBoardI18n({ locale: 'de', languages: {}, reader: reader({ 'lang/en': pack({ a: 'A' }), 'lang/de': '{not json' }) });
    assert.deepStrictEqual(loaded.tables, [{}, {}, { a: 'A' }]);
    assert.deepStrictEqual(loaded.warnings, ['de.json: malformed JSON; pack ignored.']);
  });

  test('a pack file over the read limit is ignored with a warning', async () => {
    const loaded = await loadBoardI18n({ locale: 'de', languages: {}, reader: reader({ 'lang/en': pack({ a: 'A' }), 'lang/de': { kind: 'too-large' } }) });
    assert.deepStrictEqual(loaded.tables, [{}, {}, { a: 'A' }]);
    assert.strictEqual(loaded.warnings.length, 1);
    assert.match(loaded.warnings[0], /^de\.json: larger than 2097152 bytes; pack ignored\.$/);
  });

  test('over the combined 1 MiB cap the largest non-default table is dropped, the default stays', async () => {
    const big = 'x'.repeat(700 * 1024);
    const small = 'y'.repeat(400 * 1024);
    const files = reader({
      'lang/en': pack({ a: 'A', b: 'B' }),
      'lang/pt-BR': pack({ a: big }),
      'lang/pt': pack({ b: small }),
    });
    const loaded = await loadBoardI18n({ locale: 'pt-BR', languages: {}, reader: files });
    assert.deepStrictEqual(loaded.tables[0], {}, 'the largest (current) table was dropped');
    assert.deepStrictEqual(loaded.tables[1], { b: small });
    assert.deepStrictEqual(loaded.tables[2], { a: 'A', b: 'B' });
    assert.ok(loaded.warnings.some((warning) => /exceed 1048576 bytes together; the current locale table was dropped/.test(warning)));
    assert.ok(new TextEncoder().encode(JSON.stringify(loaded.tables)).length <= MAX_TABLES_BYTES);
  });
});
