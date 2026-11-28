// The parse-time stylesheet of `window.persephone` (contract 5.4): every `--p-*` colour and metric token is
// defined before the first board script runs, so the first paint is themed. Pure.
import type { ThemeKind } from '../bridge/protocol';
import { P_COLORS, P_TOKENS, expressionFor } from './pThemeContract';

export const THEME_STYLE_ID = 'persephone-theme-init';

/**
 * `<style id="persephone-theme-init">:root{--p-bg:var(--vscode-editor-background, #1f1f1f);...}</style>` for the theme
 * kind known at build time. The colours reference `--vscode-*`, so they follow a theme switch by themselves; only the
 * kind-dependent entries (text-strong, overlay, hover fallback, graph) are fixed per build kind, and the page-side
 * inline write corrects them on the first change.
 */
export function buildPThemeStyle(kind: ThemeKind): string {
  const declarations: string[] = [];
  for (const record of P_COLORS) {
    declarations.push(`${record.name}:${expressionFor(record.name, kind)};`);
  }
  for (const [name, value] of Object.entries(P_TOKENS)) {
    declarations.push(`${name}:${value};`);
  }
  return `<style id="${THEME_STYLE_ID}">:root{${declarations.join('')}}</style>`;
}
