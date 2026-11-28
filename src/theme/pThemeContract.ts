// The `--p-*` theme contract of `window.persephone` (doc/persephone-subset.md section 5): 23 general colours and
// 14 graph colours, each with the `--vscode-*` expression that feeds it, plus the 32 fixed metric tokens.
// Pure data and two lookups: shared by the host (parse-time `<style>`) and the webview (probe resolution).
import type { ThemeKind } from '../bridge/protocol';

export type ThemeFamily = 'dark' | 'light';

export interface PColorRecord {
  /** The CSS custom property, `--p-bg`. */
  name: string;
  group: 'general' | 'graph';
  /**
   * The complete CSS colour expression per family, `--vscode-*` references already carrying their fallback,
   * so it resolves on its own. Graph colours are fixed values.
   */
  source: { dark: string; light: string };
  /** Concrete colour used when the expression cannot be resolved (Persephone's `default-dark` / `light-modern`). */
  fallback: { dark: string; light: string };
  /** High-contrast kinds use the expression of this colour instead (contract 5.3: `--p-text-strong`). */
  highContrastLike?: string;
}

const vs = (name: string, fallback: string): string => `var(--vscode-${name}, ${fallback})`;

function color(name: string, source: PColorRecord['source'], fallback: PColorRecord['fallback'], highContrastLike?: string): PColorRecord {
  return { name, group: 'general', source, fallback, ...(highContrastLike ? { highContrastLike } : {}) };
}

function graph(suffix: string, dark: string, light: string): PColorRecord {
  return { name: `--p-graph-${suffix}`, group: 'graph', source: { dark, light }, fallback: { dark, light } };
}

export const P_COLORS: readonly PColorRecord[] = [
  color('--p-bg', { dark: vs('editor-background', '#1f1f1f'), light: vs('editor-background', '#ffffff') }, { dark: '#1f1f1f', light: '#ffffff' }),
  color('--p-panel', { dark: vs('editorWidget-background', '#313131'), light: vs('editorWidget-background', '#f3f3f3') }, { dark: '#313131', light: '#f3f3f3' }),
  color('--p-bg-dark', { dark: vs('sideBar-background', '#181818'), light: vs('sideBar-background', '#f8f8f8') }, { dark: '#181818', light: '#f8f8f8' }),
  color('--p-overlay', { dark: 'rgba(0, 0, 0, 0.6)', light: 'rgba(255, 255, 255, 0.8)' }, { dark: 'rgba(0, 0, 0, 0.6)', light: 'rgba(255, 255, 255, 0.8)' }),
  color(
    '--p-hover',
    { dark: vs('list-hoverBackground', 'rgba(0, 0, 0, 0.8)'), light: vs('list-hoverBackground', 'rgba(255, 255, 255, 0.9)') },
    { dark: 'rgba(0, 0, 0, 0.8)', light: 'rgba(255, 255, 255, 0.9)' },
  ),
  color(
    '--p-tree-selection',
    { dark: vs('list-activeSelectionBackground', '#04395e'), light: vs('list-activeSelectionBackground', '#005fb8') },
    { dark: '#04395e', light: '#005FB8' },
  ),
  color(
    '--p-border',
    { dark: vs('panel-border', vs('editorGroup-border', '#3c3c3c')), light: vs('panel-border', vs('editorGroup-border', '#e5e5e5')) },
    { dark: '#3c3c3c', light: '#E5E5E5' },
  ),
  color(
    '--p-border-light',
    {
      dark: `color-mix(in srgb, ${vs('panel-border', '#3c3c3c')} 60%, ${vs('editor-background', '#1f1f1f')})`,
      light: `color-mix(in srgb, ${vs('panel-border', '#e5e5e5')} 60%, ${vs('editor-background', '#ffffff')})`,
    },
    { dark: '#2b2b2b', light: '#F0F0F0' },
  ),
  color('--p-text', { dark: vs('editor-foreground', '#cccccc'), light: vs('editor-foreground', '#3b3b3b') }, { dark: '#cccccc', light: '#3b3b3b' }),
  color(
    '--p-text-muted',
    { dark: vs('descriptionForeground', '#969696'), light: vs('descriptionForeground', '#6e7681') },
    { dark: '#969696', light: '#6E7681' },
  ),
  color(
    '--p-text-strong',
    { dark: `color-mix(in srgb, ${vs('editor-foreground', '#cccccc')} 67%, #fff)`, light: '#000000' },
    { dark: '#dddddd', light: '#000000' },
    '--p-text',
  ),
  color('--p-accent', { dark: vs('button-background', '#0078d4'), light: vs('button-background', '#005fb8') }, { dark: '#0078d4', light: '#005FB8' }),
  color('--p-accent-text', { dark: vs('button-foreground', '#ffffff'), light: vs('button-foreground', '#ffffff') }, { dark: '#ffffff', light: '#FFFFFF' }),
  color('--p-accent-hover', { dark: vs('focusBorder', '#007acc'), light: vs('focusBorder', '#005fb8') }, { dark: '#007acc', light: '#005FB8' }),
  color(
    '--p-selection-bg',
    { dark: vs('menu-selectionBackground', '#0078d4'), light: vs('menu-selectionBackground', '#005fb8') },
    { dark: '#0078d4', light: '#005FB8' },
  ),
  color(
    '--p-selection-text',
    { dark: vs('menu-selectionForeground', '#ffffff'), light: vs('menu-selectionForeground', '#ffffff') },
    { dark: '#ffffff', light: '#FFFFFF' },
  ),
  color(
    '--p-link',
    {
      dark: `color-mix(in srgb, ${vs('textLink-foreground', '#3794ff')} 50%, ${vs('editor-foreground', '#cccccc')})`,
      light: `color-mix(in srgb, ${vs('textLink-foreground', '#006ab1')} 50%, ${vs('editor-foreground', '#3b3b3b')})`,
    },
    { dark: '#82b0e6', light: '#1e4d7a' },
  ),
  color('--p-error', { dark: vs('errorForeground', '#f88070'), light: vs('errorForeground', '#cf222e') }, { dark: '#f88070', light: '#CF222E' }),
  color('--p-success', { dark: vs('testing-iconPassed', '#89d185'), light: vs('testing-iconPassed', '#1a7f37') }, { dark: '#89d185', light: '#1A7F37' }),
  color(
    '--p-warning',
    { dark: vs('editorWarning-foreground', '#cca700'), light: vs('editorWarning-foreground', '#9a6700') },
    { dark: '#cca700', light: '#9A6700' },
  ),
  color('--p-scrollbar', { dark: 'transparent', light: 'transparent' }, { dark: '#313131', light: '#F3F3F3' }),
  color(
    '--p-scrollbar-thumb',
    { dark: vs('scrollbarSlider-background', 'rgba(121, 121, 121, 0.2)'), light: vs('scrollbarSlider-background', 'rgba(100, 100, 100, 0.4)') },
    { dark: 'rgba(121, 121, 121, 0.2)', light: 'rgba(100, 100, 100, 0.4)' },
  ),
  color(
    '--p-shadow',
    { dark: vs('widget-shadow', 'rgba(0, 0, 0, 0.36)'), light: vs('widget-shadow', 'rgba(0, 0, 0, 0.16)') },
    { dark: 'rgba(0, 0, 0, 0.36)', light: 'rgba(0, 0, 0, 0.16)' },
  ),
  graph('bg', '#1f1f1f', '#FFFFFF'),
  graph('node-default', '#00bfff', '#0078d4'),
  graph('node-highlight', '#32cd32', '#1A7F37'),
  graph('node-selected', '#ffb6c1', '#CF222E'),
  graph('node-special', '#b07ce8', '#7c3aed'),
  graph('border-default', '#00bfff', '#0078d4'),
  graph('border-highlight', '#228b22', '#1A7F37'),
  graph('border-selected', '#fa8072', '#CF222E'),
  graph('border-special', '#9055c8', '#6d28d9'),
  graph('link-default', '#778899', '#C0C0C0'),
  graph('link-selected', '#ffb6c1', '#CF222E'),
  graph('label-bg', 'rgba(121, 121, 121, 0.2)', 'rgba(243, 243, 243, 0.85)'),
  graph('label-text', '#cccccc', '#3B3B3B'),
  graph('group-border', '#3a6ea5', '#2a5a8a'),
];

/** The metric tokens (contract 5.5): Persephone's values, fixed, theme-independent. 32 names. */
export const P_TOKENS: Readonly<Record<string, string>> = Object.freeze({
  '--p-space-xs': '2px',
  '--p-space-sm': '4px',
  '--p-space-md': '8px',
  '--p-space-lg': '12px',
  '--p-space-xl': '16px',
  '--p-space-xxl': '24px',
  '--p-space-xxxl': '32px',
  '--p-gap-xs': '2px',
  '--p-gap-sm': '4px',
  '--p-gap-md': '6px',
  '--p-gap-lg': '8px',
  '--p-gap-xl': '12px',
  '--p-gap-xxl': '16px',
  '--p-radius-xs': '2px',
  '--p-radius-sm': '3px',
  '--p-radius-md': '4px',
  '--p-radius-lg': '6px',
  '--p-radius-xl': '8px',
  '--p-radius-full': '50%',
  '--p-size-icon-sm': '12px',
  '--p-size-icon-md': '16px',
  '--p-size-icon-lg': '20px',
  '--p-size-control-sm': '24px',
  '--p-size-control-md': '26px',
  '--p-size-control-lg': '32px',
  '--p-font-xs': '12px',
  '--p-font-sm': '12px',
  '--p-font-md': '13px',
  '--p-font-base': '14px',
  '--p-font-lg': '16px',
  '--p-font-xl': '20px',
  '--p-font-xxl': '24px',
});

export function familyOf(kind: ThemeKind): ThemeFamily {
  return kind === 'light' || kind === 'high-contrast-light' ? 'light' : 'dark';
}

export function isHighContrast(kind: ThemeKind): boolean {
  return kind === 'high-contrast' || kind === 'high-contrast-light';
}

function recordNamed(name: string): PColorRecord {
  const record = P_COLORS.find((candidate) => candidate.name === name);
  if (!record) {
    throw new Error(`Unknown theme colour ${name}.`);
  }
  return record;
}

/** The CSS expression that resolves `name` for `kind` (dark kinds and high-contrast use the dark set, light kinds the light set). */
export function expressionFor(name: string, kind: ThemeKind): string {
  const record = recordNamed(name);
  if (record.highContrastLike && isHighContrast(kind)) {
    return expressionFor(record.highContrastLike, kind);
  }
  return record.source[familyOf(kind)];
}

/** The concrete fallback colour of `name` for `kind`. */
export function fallbackFor(name: string, kind: ThemeKind): string {
  const record = recordNamed(name);
  if (record.highContrastLike && isHighContrast(kind)) {
    return fallbackFor(record.highContrastLike, kind);
  }
  return record.fallback[familyOf(kind)];
}
