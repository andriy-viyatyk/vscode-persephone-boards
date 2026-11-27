import { ColorThemeKind } from 'vscode';
import { escapeHtml } from '../host/boardHtml';
import { BOARD_FEATURES, BRIDGE_API_VERSION, BRIDGE_PROTOCOL_VERSION, type BootContext, type ThemeKind } from './protocol';

export function themeKindName(kind: ColorThemeKind): ThemeKind {
  switch (kind) {
    case ColorThemeKind.Light:
      return 'light';
    case ColorThemeKind.HighContrast:
      return 'high-contrast';
    case ColorThemeKind.HighContrastLight:
      return 'high-contrast-light';
    default:
      return 'dark';
  }
}

/** The boot-context `<meta>`: an attribute-escaped JSON string, so no inline script and any CSP works. */
export function buildBootMeta(options: { themeKind: ThemeKind; features?: BootContext['features'] }): string {
  const context: BootContext = {
    v: BRIDGE_PROTOCOL_VERSION,
    version: BRIDGE_API_VERSION,
    features: options.features ?? [...BOARD_FEATURES],
    themeKind: options.themeKind,
  };
  return `<meta name="board-boot" content="${escapeHtml(JSON.stringify(context))}">`;
}
