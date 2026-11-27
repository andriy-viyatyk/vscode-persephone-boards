import { ColorThemeKind } from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { escapeHtml } from '../host/boardHtml';
import type { BoardHostKind } from '../host/boardPanelHooks';
import type { EffectiveGrant } from '../permissions/effectiveGrant';
import {
  BASE_FEATURES,
  BRIDGE_API_VERSION,
  BRIDGE_PROTOCOL_VERSION,
  isBoardFeature,
  type BootContext,
  type ThemeKind,
} from './protocol';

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
    features: options.features ?? [...BASE_FEATURES],
    themeKind: options.themeKind,
  };
  return `<meta name="board-boot" content="${escapeHtml(JSON.stringify(context))}">`;
}

/** Features a host gets: the base set, plus `document` when the board is a file editor. */
export function featuresForHost(kind: BoardHostKind): BootContext['features'] {
  return kind === 'editor' ? [...BASE_FEATURES, 'document'] : [...BASE_FEATURES];
}

/**
 * The features a panel reports: the host's, `settings` when the board declares at least one valid setting
 * (right after `state` and `theme`), plus the granted ones that are registered features. The boot meta and
 * `hello` both use this so they cannot drift.
 */
export function boardFeatures(
  kind: BoardHostKind,
  grant: Pick<EffectiveGrant, 'features'>,
  entry: Pick<BoardEntry, 'manifest'>,
): BootContext['features'] {
  const host = featuresForHost(kind);
  const settings: BootContext['features'] = (entry.manifest?.manifest.settings.length ?? 0) > 0 ? ['settings'] : [];
  return [...host.slice(0, BASE_FEATURES.length), ...settings, ...host.slice(BASE_FEATURES.length), ...grant.features().filter(isBoardFeature)];
}
