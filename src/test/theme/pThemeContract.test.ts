import * as assert from 'assert';
import type { ThemeKind } from '../../bridge/protocol';
import { P_COLORS, P_TOKENS, expressionFor, fallbackFor } from '../../theme/pThemeContract';
import { THEME_STYLE_ID, buildPThemeStyle } from '../../theme/pThemeStyle';

const KINDS: ThemeKind[] = ['dark', 'light', 'high-contrast', 'high-contrast-light'];

suite('pThemeContract', () => {
  test('23 general + 14 graph colour names, 32 tokens, all distinct and --p- prefixed', () => {
    assert.strictEqual(P_COLORS.filter((record) => record.group === 'general').length, 23);
    assert.strictEqual(P_COLORS.filter((record) => record.group === 'graph').length, 14);
    assert.strictEqual(Object.keys(P_TOKENS).length, 32);
    const names = [...P_COLORS.map((record) => record.name), ...Object.keys(P_TOKENS)];
    assert.strictEqual(new Set(names).size, names.length);
    assert.ok(names.every((name) => name.startsWith('--p-')));
  });

  test('every colour has a source per kind and both fallbacks', () => {
    for (const record of P_COLORS) {
      assert.ok(record.source.dark && record.source.light && record.fallback.dark && record.fallback.light, record.name);
      for (const kind of KINDS) {
        assert.ok(expressionFor(record.name, kind), `${record.name} ${kind}`);
        assert.ok(fallbackFor(record.name, kind), `${record.name} ${kind}`);
      }
    }
  });

  test('general colours read a --vscode-* variable carrying a fallback; graph colours are fixed values', () => {
    for (const record of P_COLORS) {
      if (record.group === 'graph') {
        assert.ok(!/var\(/.test(record.source.dark + record.source.light), record.name);
      } else if (!['--p-overlay', '--p-scrollbar', '--p-text-strong'].includes(record.name)) {
        assert.match(record.source.dark, /var\(--vscode-[A-Za-z-]+, /, record.name);
        assert.match(record.source.light, /var\(--vscode-[A-Za-z-]+, /, record.name);
      }
    }
  });

  test('token values equal the contract table (section 5.5)', () => {
    assert.deepStrictEqual({ ...P_TOKENS }, {
      '--p-space-xs': '2px', '--p-space-sm': '4px', '--p-space-md': '8px', '--p-space-lg': '12px', '--p-space-xl': '16px', '--p-space-xxl': '24px', '--p-space-xxxl': '32px',
      '--p-gap-xs': '2px', '--p-gap-sm': '4px', '--p-gap-md': '6px', '--p-gap-lg': '8px', '--p-gap-xl': '12px', '--p-gap-xxl': '16px',
      '--p-radius-xs': '2px', '--p-radius-sm': '3px', '--p-radius-md': '4px', '--p-radius-lg': '6px', '--p-radius-xl': '8px', '--p-radius-full': '50%',
      '--p-size-icon-sm': '12px', '--p-size-icon-md': '16px', '--p-size-icon-lg': '20px', '--p-size-control-sm': '24px', '--p-size-control-md': '26px', '--p-size-control-lg': '32px',
      '--p-font-xs': '12px', '--p-font-sm': '12px', '--p-font-md': '13px', '--p-font-base': '14px', '--p-font-lg': '16px', '--p-font-xl': '20px', '--p-font-xxl': '24px',
    });
    assert.ok(Object.isFrozen(P_TOKENS));
  });

  test('--p-text-strong: dark mixes towards white, light is #000, high-contrast kinds follow --p-text', () => {
    assert.match(expressionFor('--p-text-strong', 'dark'), /^color-mix\(in srgb, var\(--vscode-editor-foreground, #cccccc\) 67%, #fff\)$/);
    assert.strictEqual(expressionFor('--p-text-strong', 'light'), '#000000');
    assert.strictEqual(expressionFor('--p-text-strong', 'high-contrast'), expressionFor('--p-text', 'high-contrast'));
    assert.strictEqual(expressionFor('--p-text-strong', 'high-contrast-light'), expressionFor('--p-text', 'high-contrast-light'));
    assert.strictEqual(fallbackFor('--p-text-strong', 'dark'), '#dddddd');
    assert.strictEqual(fallbackFor('--p-text-strong', 'high-contrast-light'), '#3b3b3b');
  });

  test('dark kinds use the dark set and light kinds the light set', () => {
    assert.strictEqual(expressionFor('--p-bg', 'high-contrast'), expressionFor('--p-bg', 'dark'));
    assert.strictEqual(expressionFor('--p-bg', 'high-contrast-light'), expressionFor('--p-bg', 'light'));
    assert.strictEqual(fallbackFor('--p-graph-bg', 'light'), '#FFFFFF');
    assert.strictEqual(fallbackFor('--p-graph-bg', 'dark'), '#1f1f1f');
    assert.strictEqual(fallbackFor('--p-overlay', 'light'), 'rgba(255, 255, 255, 0.8)');
  });

  test('--p-border falls back to the editor group border before its constant', () => {
    assert.strictEqual(expressionFor('--p-border', 'dark'), 'var(--vscode-panel-border, var(--vscode-editorGroup-border, #3c3c3c))');
  });
});

suite('buildPThemeStyle', () => {
  test('is one :root rule inside <style id="persephone-theme-init"> with every name exactly once', () => {
    for (const kind of KINDS) {
      const style = buildPThemeStyle(kind);
      assert.ok(style.startsWith(`<style id="${THEME_STYLE_ID}">:root{`));
      assert.ok(style.endsWith('}</style>'));
      for (const name of [...P_COLORS.map((record) => record.name), ...Object.keys(P_TOKENS)]) {
        assert.strictEqual(style.split(`${name}:`).length - 1, 1, `${name} in ${kind}`);
      }
      assert.ok(!style.includes('<script') && !style.includes('</style><'));
    }
  });

  test('snapshot of the first declarations (dark)', () => {
    const style = buildPThemeStyle('dark');
    assert.ok(style.startsWith('<style id="persephone-theme-init">:root{--p-bg:var(--vscode-editor-background, #1f1f1f);--p-panel:var(--vscode-editorWidget-background, #313131);'));
    assert.ok(style.includes('--p-overlay:rgba(0, 0, 0, 0.6);'));
    assert.ok(style.includes('--p-space-xs:2px;'));
    assert.ok(style.includes('--p-graph-node-default:#00bfff;'));
  });

  test('the kind selects the kind-dependent entries', () => {
    assert.ok(buildPThemeStyle('light').includes('--p-text-strong:#000000;'));
    assert.ok(buildPThemeStyle('light').includes('--p-graph-node-default:#0078d4;'));
    assert.ok(buildPThemeStyle('dark').includes('--p-text-strong:color-mix('));
  });
});
