// The pure parts of the board chrome: breadcrumb rules, the `{ file }` icon path rule, the icon set and the styles.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { P_COLORS, P_TOKENS } from '../../../theme/pThemeContract';
import { breadcrumbClickValue, breadcrumbParts, splitWithSeparators } from '../../../webview/persephone/chrome/breadcrumbModel';
import { CHROME_CSS, CHROME_FONT_FAMILY, FOOTER_HEIGHT, TOOLBAR_HEIGHT, layoutRule } from '../../../webview/persephone/chrome/chromeStyles';
import { confinedIconUrl } from '../../../webview/persephone/chrome/iconFilePath';
import { CORE_ICONS } from '../../../webview/persephone/chrome/coreIcons';
import { ICON_SET } from '../../../webview/persephone/chrome/iconSet';

const ROOT = path.resolve(__dirname, '../../../..');
const P_VARIABLES = new Set([...P_COLORS.map((record) => record.name), ...Object.keys(P_TOKENS)]);

suite('breadcrumb model (Persephone BreadcrumbView rules)', () => {
  test('splitting trims, drops empty segments and splits on any separator character', () => {
    assert.deepStrictEqual(splitWithSeparators(' a / b//c ', '/'), ['a', 'b', 'c']);
    assert.deepStrictEqual(splitWithSeparators('a/b\\c', '/\\'), ['a', 'b', 'c']);
    assert.deepStrictEqual(splitWithSeparators('a.b', '.'), ['a', 'b'], 'regex characters are escaped');
  });

  test('parts: root, then a ">" and a segment per segment; the last (or the root) is current', () => {
    assert.deepStrictEqual(breadcrumbParts('Home', '', '/').map((part) => [part.part, part.text, part.current]), [['root', 'Home', true]]);
    assert.deepStrictEqual(
      breadcrumbParts('Home', 'a/b', '/').map((part) => [part.part, part.text, part.current]),
      [['root', 'Home', false], ['separator', '>', false], ['segment', 'a', false], ['separator', '>', false], ['segment', 'b', true]],
    );
  });

  test('clicks: the root emits "", an ancestor the joined prefix, the current part and a separator nothing', () => {
    assert.strictEqual(breadcrumbClickValue('root', false, NaN, 'a/b/c', '/'), '');
    assert.strictEqual(breadcrumbClickValue('root', true, NaN, '', '/'), undefined);
    assert.strictEqual(breadcrumbClickValue('segment', false, 0, 'a/b/c', '/'), 'a');
    assert.strictEqual(breadcrumbClickValue('segment', false, 1, 'a/b/c', '/'), 'a/b');
    assert.strictEqual(breadcrumbClickValue('segment', true, 2, 'a/b/c', '/'), undefined);
    assert.strictEqual(breadcrumbClickValue('separator', false, NaN, 'a/b', '/'), undefined);
    assert.strictEqual(breadcrumbClickValue('segment', false, 9, 'a/b', '/'), undefined);
  });

  test('the join uses the first separator', () => {
    assert.strictEqual(breadcrumbClickValue('segment', false, 0, 'a>b>c', '>/'), 'a');
    assert.strictEqual(breadcrumbClickValue('segment', false, 1, 'a>b/c', '>/'), 'a>b');
  });
});

suite('icon file path rule', () => {
  const base = 'https://file.vscode-resource.example/boards/demo/';

  test('a relative path resolves under the board folder', () => {
    assert.strictEqual(confinedIconUrl(base, 'icons/a.svg'), `${base}icons/a.svg`);
    assert.strictEqual(confinedIconUrl(base, 'icons\\a.svg'), `${base}icons/a.svg`);
  });

  test('absolute paths, drive letters, .. and NUL are refused with the Persephone text', () => {
    for (const bad of ['/etc/x.svg', '\\x.svg', 'C:\\x.svg', 'c:x.svg', '../x.svg', 'a/../../x.svg', 'a\\..\\x.svg', 'a\0.svg', '']) {
      assert.throws(() => confinedIconUrl(base, bad), { message: 'Toolbar icon file must be a board-root-relative path.' }, JSON.stringify(bad));
    }
  });

  test('an encoded .. that would leave the folder is refused', () => {
    assert.throws(() => confinedIconUrl(base, 'a/%2e%2e/%2e%2e/x.svg'), { message: 'Toolbar icon file escapes the board root.' });
  });

  test('a base without a trailing slash resolves against its folder', () => {
    assert.strictEqual(confinedIconUrl('https://h.example/boards/demo/index.html', 'a.svg'), 'https://h.example/boards/demo/a.svg');
  });
});

suite('icon set', () => {
  test('121 icons, with the names the chrome itself needs', () => {
    assert.strictEqual(Object.keys(ICON_SET).length, 121);
    for (const name of ['circle', 'close', 'more-horiz', 'refresh', 'copy', 'persephone', 'board-color']) {
      assert.ok(ICON_SET[name], name);
    }
  });

  test('the chrome needs only circle, close and more-horiz inline; the built chrome-icons.json holds all the others', function () {
    assert.deepStrictEqual(Object.keys(CORE_ICONS).sort(), ['circle', 'close', 'more-horiz']);
    const built = path.join(ROOT, 'dist/webview/chrome-icons.json');
    if (!fs.existsSync(built)) {
      this.skip();
    }
    const lazy = JSON.parse(fs.readFileSync(built, 'utf8')) as Record<string, unknown>;
    const expected = Object.keys(ICON_SET).filter((name) => !(name in CORE_ICONS)).sort();
    assert.deepStrictEqual(Object.keys(lazy).sort(), expected);
    assert.deepStrictEqual(lazy.home, ICON_SET.home);
  });

  test('every entry has a viewBox and a body (the `empty` icon is blank by design), and no Persephone-internal colour variable', () => {
    for (const [name, [viewBox, body]] of Object.entries(ICON_SET)) {
      assert.match(viewBox, /^-?\d+( -?\d+){3}$/, name);
      assert.ok(body.length > 0 || name === 'empty', name);
      assert.ok(!/--color-/.test(body), `${name} uses a Persephone-internal variable`);
    }
  });

  test('the names equal the Persephone icon registry when PERSEPHONE_SRC is set', function () {
    const source = process.env.PERSEPHONE_SRC;
    if (!source) {
      this.skip();
    }
    const registry = fs.readFileSync(path.join(source, 'renderer/theme/icon-registry.ts'), 'utf8');
    const block = registry.slice(registry.indexOf('const ICONS = {'), registry.indexOf('} as const satisfies'));
    const names = [...block.matchAll(/"([\w-]+)":\s*\w+,/g)].map((match) => match[1]).sort();
    assert.deepStrictEqual(Object.keys(ICON_SET).sort(), names);
  });
});

suite('chrome styles', () => {
  test('layout rule: only the visible side', () => {
    assert.strictEqual(layoutRule(true, false), `:root { box-sizing: border-box; padding-top: ${TOOLBAR_HEIGHT}px; scroll-padding-top: ${TOOLBAR_HEIGHT}px; }`);
    assert.strictEqual(layoutRule(false, true), `:root { box-sizing: border-box; padding-bottom: ${FOOTER_HEIGHT}px; scroll-padding-bottom: ${FOOTER_HEIGHT}px; }`);
    assert.ok(layoutRule(true, true).includes('padding-top') && layoutRule(true, true).includes('padding-bottom'));
  });

  test('the bars are 30px', () => {
    assert.strictEqual(TOOLBAR_HEIGHT, 30);
    assert.strictEqual(FOOTER_HEIGHT, 30);
  });

  test('no colour literal, and every variable is in the --p-* contract', () => {
    assert.ok(!/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(CHROME_CSS), 'a hex / rgb / hsl colour');
    for (const name of CHROME_CSS.match(/var\(--p-[a-z0-9-]+/g) ?? []) {
      assert.ok(P_VARIABLES.has(name.slice(4)), `${name} is not in the --p-* contract`);
    }
    assert.ok(!/var\(--(?!p-)/.test(CHROME_CSS), 'a non --p-* variable');
  });

  test('the font stack is the one board-base.css gives a board body', () => {
    const css = fs.readFileSync(path.join(ROOT, 'templates', '_shared', 'board-base.css'), 'utf8');
    const match = /body\s*\{[^}]*font-family:\s*([^;]+);/.exec(css);
    assert.ok(match);
    assert.strictEqual(match[1].trim(), CHROME_FONT_FAMILY);
  });
});
