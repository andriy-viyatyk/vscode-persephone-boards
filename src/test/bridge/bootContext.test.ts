import * as assert from 'assert';
import * as vscode from 'vscode';
import { boardFeatures, buildBootMeta, themeKindName } from '../../bridge/bootContext';
import { computeEffectiveGrant } from '../../permissions/effectiveGrant';
import { makeBoardEntry } from '../helpers/testPermissions';
import { parseBootContext } from '../../webview/boardApi';

suite('bootContext', () => {
  test('meta is attribute-escaped and round-trips through the webview parser', () => {
    const meta = buildBootMeta({ themeKind: 'high-contrast-light' });
    assert.ok(/^<meta name="board-boot" content="[^"<>]*">$/.test(meta));
    const content = /content="([^"]*)"/.exec(meta)?.[1] ?? '';
    const decoded = content.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    assert.deepStrictEqual(parseBootContext(decoded), { v: 1, version: '0.3.0', features: ['state', 'theme'], themeKind: 'high-contrast-light' });
  });

  test('hostile feature text cannot break out of the attribute', () => {
    const meta = buildBootMeta({ themeKind: 'dark', features: ['"><script>x</script>' as never] });
    assert.ok(!meta.includes('<script>'));
    assert.strictEqual(meta.match(/"/g)?.length, 4);
  });

  test('boardFeatures: host features, plus only granted features that are registered', () => {
    const none = computeEffectiveGrant(makeBoardEntry('a', {}), undefined, true, undefined);
    assert.deepStrictEqual(boardFeatures('tab', none), ['state', 'theme']);
    assert.deepStrictEqual(boardFeatures('editor', none), ['state', 'theme', 'document']);
    // `fs` and `execute` are registered features: they show up once granted.
    const board = computeEffectiveGrant(makeBoardEntry('a', { fileSystem: 'board' }), undefined, true, undefined);
    assert.deepStrictEqual(board.features(), ['fs']);
    assert.deepStrictEqual(boardFeatures('tab', board), ['state', 'theme', 'fs']);
    assert.deepStrictEqual(boardFeatures('editor', board), ['state', 'theme', 'document', 'fs']);
    assert.deepStrictEqual(boardFeatures('tab', { features: () => ['execute', 'nonsense'] }), ['state', 'theme', 'execute']);
  });

  test('themeKindName maps all four kinds', () => {
    assert.strictEqual(themeKindName(vscode.ColorThemeKind.Light), 'light');
    assert.strictEqual(themeKindName(vscode.ColorThemeKind.Dark), 'dark');
    assert.strictEqual(themeKindName(vscode.ColorThemeKind.HighContrast), 'high-contrast');
    assert.strictEqual(themeKindName(vscode.ColorThemeKind.HighContrastLight), 'high-contrast-light');
  });

  test('parseBootContext rejects garbage', () => {
    for (const bad of [undefined, '', 'x', '{}', '[]', '{"v":2}', '{"v":1,"version":"1","features":[],"themeKind":"pink"}']) {
      assert.strictEqual(parseBootContext(bad), undefined);
    }
  });
});
