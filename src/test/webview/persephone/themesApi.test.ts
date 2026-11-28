import * as assert from 'assert';
import { P_COLORS, P_TOKENS } from '../../../theme/pThemeContract';
import { createThemesApi, withGraphPalette, type BoardThemePalette } from '../../../webview/persephone/themes-api';
import { normalizeCssColor } from '../../../webview/persephone/themeColor';
import { FakeTheme, makeDeps, snapshotFor } from './helpers';

type Themes = {
  theme: BoardThemePalette;
  getTheme(): BoardThemePalette;
  tokens: Record<string, string>;
  getTokens(): Record<string, string>;
  onThemeChange(callback: (theme: BoardThemePalette) => void): () => void;
};

function build() {
  const env = makeDeps();
  const api = createThemesApi(env.deps).api as Themes;
  return { ...env, api, fake: env.theme as FakeTheme };
}

suite('persephone theme API', () => {
  test('graph is derived from --p-graph-* and camel-cased', () => {
    const palette = withGraphPalette(snapshotFor('dark'));
    assert.strictEqual(Object.keys(palette.graph).length, 14);
    assert.strictEqual(palette.graph.nodeDefault, palette.vars['--p-graph-node-default']);
    assert.strictEqual(palette.graph.labelBg, palette.vars['--p-graph-label-bg']);
    assert.strictEqual(palette.graph.groupBorder, palette.vars['--p-graph-group-border']);
    assert.ok(Object.keys(palette.graph).every((key) => /^[a-z]+(?:[A-Z][a-z]*)*$/.test(key)));
    assert.strictEqual(Object.keys(palette.vars).length, 37);
  });

  test('theme is a getter and equals getTheme(); the shape is { id, isDark, vars, graph }', () => {
    const { api } = build();
    assert.strictEqual(api.theme, api.getTheme());
    assert.deepStrictEqual(Object.keys(api.theme).sort(), ['graph', 'id', 'isDark', 'vars']);
    assert.strictEqual(api.theme.isDark, true);
  });

  test('a theme change makes a new object, writes the inline vars once and notifies', () => {
    const { api, fake } = build();
    const before = api.theme;
    const seen: BoardThemePalette[] = [];
    api.onThemeChange((theme) => void seen.push(theme));
    assert.strictEqual(seen.length, 1, 'replay');
    fake.change(snapshotFor('light', 'light-theme'));
    assert.strictEqual(seen.length, 2);
    assert.notStrictEqual(api.theme, before);
    assert.strictEqual(api.theme.id, 'light-theme');
    assert.strictEqual(api.theme.isDark, false);
    assert.strictEqual(seen[1], api.theme);
    assert.strictEqual(fake.applied.length, 1);
    assert.strictEqual(fake.applied[0]['--p-bg'], api.theme.vars['--p-bg']);
  });

  test('onThemeChange replays the current theme synchronously inside the call, then fires; unsubscribe stops it', () => {
    const { api, fake } = build();
    const seen: string[] = [];
    const off = api.onThemeChange((theme) => void seen.push(theme.id));
    assert.deepStrictEqual(seen, ['theme']);
    fake.change(snapshotFor('dark', 'second'));
    assert.deepStrictEqual(seen, ['theme', 'second']);
    off();
    fake.change(snapshotFor('dark', 'third'));
    assert.deepStrictEqual(seen, ['theme', 'second']);
  });

  test('emits only on a change of id, isDark or a colour: a repeated trigger is a no-op', () => {
    const { api, fake } = build();
    const seen: string[] = [];
    api.onThemeChange((theme) => void seen.push(theme.id));
    fake.trigger();
    fake.trigger();
    assert.strictEqual(seen.length, 1);
    fake.change(snapshotFor('dark', 'renamed'));
    assert.strictEqual(seen.length, 2);
    const recoloured = snapshotFor('dark', 'renamed');
    recoloured.vars['--p-accent'] = '#123456';
    fake.change(recoloured);
    assert.strictEqual(seen.length, 3);
    fake.trigger();
    assert.strictEqual(seen.length, 3);
    assert.strictEqual(api.theme.vars['--p-accent'], '#123456');
  });

  test('tokens is frozen, getTokens() is the non-frozen backing object with the same 32 names', () => {
    const { api } = build();
    assert.ok(Object.isFrozen(api.tokens));
    assert.ok(!Object.isFrozen(api.getTokens()));
    assert.deepStrictEqual({ ...api.tokens }, api.getTokens());
    assert.deepStrictEqual(api.getTokens(), { ...P_TOKENS });
    assert.strictEqual(Object.keys(api.tokens).length, 32);
    assert.strictEqual(api.getTokens(), api.getTokens());
  });

  test('every contract colour is present in the fake snapshot (shape check)', () => {
    assert.deepStrictEqual(Object.keys(snapshotFor('light').vars).sort(), P_COLORS.map((record) => record.name).sort());
  });
});

suite('normalizeCssColor', () => {
  test('plain computed colours', () => {
    assert.strictEqual(normalizeCssColor('rgb(18, 19, 20)'), '#121314');
    assert.strictEqual(normalizeCssColor('rgba(255, 255, 255, 0.08)'), 'rgba(255, 255, 255, 0.08)');
    assert.strictEqual(normalizeCssColor('rgba(0, 0, 0, 0)'), 'rgba(0, 0, 0, 0)');
    assert.strictEqual(normalizeCssColor('rgb(0 0 0 / 60%)'), 'rgba(0, 0, 0, 0.6)');
    assert.strictEqual(normalizeCssColor('transparent'), 'rgba(0, 0, 0, 0)');
  });

  test('color(srgb ...) as getComputedStyle returns it for color-mix (measured M3)', () => {
    assert.strictEqual(normalizeCssColor('color(srgb 0.821333 0.829216 0.831843)'), '#d1d3d4');
    assert.strictEqual(normalizeCssColor('color(srgb 1 1 1 / 0.5)'), 'rgba(255, 255, 255, 0.5)');
    assert.strictEqual(normalizeCssColor('color(srgb 0 0 0)'), '#000000');
    assert.strictEqual(normalizeCssColor('color(srgb 1 0.5 0)'), '#ff8000');
  });

  test('hex input and rejections', () => {
    assert.strictEqual(normalizeCssColor('#ABC'), '#aabbcc');
    assert.strictEqual(normalizeCssColor('#1F1F1F'), '#1f1f1f');
    assert.strictEqual(normalizeCssColor('#ff000080'), 'rgba(255, 0, 0, 0.502)');
    for (const bad of ['', 'red', 'hsl(0 0% 0%)', 'color(display-p3 1 0 0)', 'rgb(1, 2)', 'rgb(a, b, c)', '#12']) {
      assert.strictEqual(normalizeCssColor(bad), undefined, bad);
    }
  });
});
