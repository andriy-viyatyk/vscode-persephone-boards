import * as assert from 'assert';
import { PERSEPHONE_BOOT_ID, buildPersephoneBootBlock, type PersephoneBoot, parsePersephoneBoot, safeJson } from '../../bridge/persephoneBoot';

const boot: PersephoneBoot = {
  locale: 'pt-BR',
  tables: [{ a: 'A' }, {}, { a: { one: '1', other: '2' } }],
  themeKind: 'dark',
  warnings: ['careful'],
};

function textOf(block: string): string {
  const match = new RegExp(`^<script type="application/json" id="${PERSEPHONE_BOOT_ID}">([\\s\\S]*)</script>$`).exec(block);
  assert.ok(match, 'block shape');
  return match[1];
}

suite('persephone boot block', () => {
  test('round trips through the page parser', () => {
    assert.deepStrictEqual(parsePersephoneBoot(textOf(buildPersephoneBootBlock(boot))), boot);
  });

  test('hostile text cannot end the script element: every < is escaped', () => {
    const block = buildPersephoneBootBlock({ ...boot, warnings: ['</script><script>alert(1)</script><!--'] });
    const inner = textOf(block);
    assert.ok(!inner.includes('<'));
    assert.strictEqual(block.match(/<\/script>/g)?.length, 1);
    assert.deepStrictEqual(parsePersephoneBoot(inner)?.warnings, ['</script><script>alert(1)</script><!--']);
  });

  test('safeJson escapes < only', () => {
    assert.strictEqual(safeJson({ a: '<b>' }), '{"a":"\\u003cb>"}');
  });

  test('parse rejects absent or malformed blocks', () => {
    for (const bad of [undefined, null, '', 'nope', '{}', JSON.stringify({ ...boot, locale: 5 }), JSON.stringify({ ...boot, themeKind: 'blue' }), JSON.stringify({ ...boot, tables: [{}, {}] }), JSON.stringify({ ...boot, tables: [{}, {}, 3] }), JSON.stringify({ ...boot, warnings: [1] })]) {
      assert.strictEqual(parsePersephoneBoot(bad), undefined, String(bad));
    }
  });
});
