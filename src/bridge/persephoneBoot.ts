// The boot block of `window.persephone`: a JSON data block the host writes into `<head>` before the bootstrap, so
// the page reads its locale and message tables synchronously at the first script. A `<script type="application/json">`
// is not executed (it is outside `script-src`) and, unlike a `<meta content>`, needs no attribute escaping for large
// language packs. Pure: no `vscode` import; shared by the host (build) and the webview (parse).
import { isThemeKind, type ThemeKind } from './protocol';
import type { BoardI18nTable, BoardI18nTables } from '../i18n/formatMessage';

export const PERSEPHONE_BOOT_ID = 'persephone-boot';

export interface PersephoneBoot {
  /** `vscode.env.language` normalised like Persephone's locale codes. */
  locale: string;
  /** Current, base, default (see `loadBoardI18n`). */
  tables: BoardI18nTables;
  /** The theme kind at build time: `isDark` and the fallbacks before `<body>` exists. */
  themeKind: ThemeKind;
  /** Language-pack load warnings; the page prints each with `console.warn` so they reach the board's debug buffer. */
  warnings: string[];
}

/** `JSON.stringify` that cannot end the `<script>` element early (Persephone's `safeJson`). */
export function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function buildPersephoneBootBlock(boot: PersephoneBoot): string {
  return `<script type="application/json" id="${PERSEPHONE_BOOT_ID}">${safeJson(boot)}</script>`;
}

function isTable(value: unknown): value is BoardI18nTable {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The boot block's text, or `undefined` when it is absent or malformed (the page then runs with defaults). */
export function parsePersephoneBoot(text: string | null | undefined): PersephoneBoot | undefined {
  if (!text) {
    return undefined;
  }
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    const tables = raw.tables;
    if (
      typeof raw.locale !== 'string' ||
      !isThemeKind(raw.themeKind) ||
      !Array.isArray(tables) ||
      tables.length !== 3 ||
      !tables.every(isTable) ||
      !Array.isArray(raw.warnings) ||
      !raw.warnings.every((warning) => typeof warning === 'string')
    ) {
      return undefined;
    }
    return { locale: raw.locale, tables: tables as BoardI18nTables, themeKind: raw.themeKind, warnings: raw.warnings as string[] };
  } catch {
    return undefined;
  }
}

export function fallbackPersephoneBoot(themeKind: ThemeKind): PersephoneBoot {
  return { locale: 'en', tables: [{}, {}, {}], themeKind, warnings: [] };
}
