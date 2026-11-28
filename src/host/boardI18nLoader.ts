// One job: build the three message tables of a board page from its `languages` declaration, at page build time
// (`t()` must be synchronous at the first script, so the host reads the packs, as Persephone does in
// `renderer/api/boards/board-i18n.ts:24-69`). The file system is a port, so no `vscode` import here.
import { normalizeBoardLanguages } from '../board/boardLanguages';
import type { BoardI18nTable, BoardI18nTables } from '../i18n/formatMessage';
import { baseLocaleCode } from '../i18n/localeCode';
import { packCodesFor, parseBoardLanguagePack, validateBoardTranslationPack, type BoardPack } from '../i18n/boardLanguagePack';

/** One pack file may be at most 2 MiB. */
export const MAX_PACK_FILE_BYTES = 2 * 1024 * 1024;
/** The three tables ride in the page HTML on every build: their combined JSON may be at most 1 MiB. */
export const MAX_TABLES_BYTES = 1024 * 1024;

export type PackRead = { kind: 'ok'; text: string } | { kind: 'missing' } | { kind: 'too-large' };

/** Reads `<languages.folder>/<code>.json` of one board. */
export interface BoardPackReader {
  read(folder: string, code: string): Promise<PackRead>;
}

export interface BoardI18nLoad {
  tables: BoardI18nTables;
  warnings: string[];
}

function tablesBytes(tables: readonly BoardI18nTable[]): number {
  return new TextEncoder().encode(JSON.stringify(tables)).length;
}

/**
 * `[current, base, default]`. A board without a usable `languages` declaration has three empty tables. A table whose
 * code repeats an earlier slot (`de` for both current and base, the default for current) is left empty: the lookup
 * result is the same and the page does not carry it twice.
 */
export async function loadBoardI18n(options: { locale: string; languages: unknown; reader: BoardPackReader }): Promise<BoardI18nLoad> {
  const languages = normalizeBoardLanguages(options.languages);
  if (!languages) {
    return { tables: [{}, {}, {}], warnings: [] };
  }
  const warnings: string[] = [];
  const codes = packCodesFor(options.locale, languages.default);
  const loaded = new Map<string, BoardPack>();
  for (const code of codes) {
    const read = await options.reader.read(languages.folder, code);
    if (read.kind === 'ok') {
      loaded.set(code, parseBoardLanguagePack(read.text, code));
      continue;
    }
    if (read.kind === 'too-large') {
      warnings.push(`${code}.json: larger than ${MAX_PACK_FILE_BYTES} bytes; pack ignored.`);
    }
    if (code === languages.default) {
      warnings.push(`Board language pack ${code}.json is missing or unreadable.`);
    }
  }
  const defaultTable = loaded.get(languages.default)?.messages ?? {};
  for (const code of codes) {
    const pack = loaded.get(code);
    if (pack && code !== languages.default) {
      loaded.set(code, validateBoardTranslationPack(code, pack, defaultTable));
    }
  }
  for (const pack of loaded.values()) {
    warnings.push(...pack.warnings);
  }
  const base = baseLocaleCode(options.locale);
  const baseCode = base === options.locale || base === languages.default ? undefined : base;
  const currentCode = options.locale === languages.default ? undefined : options.locale;
  const tables: BoardI18nTables = [
    (currentCode && loaded.get(currentCode)?.messages) || {},
    (baseCode && loaded.get(baseCode)?.messages) || {},
    defaultTable,
  ];
  // Over the cap: drop the largest non-default table until it fits (the default pack always stays).
  while (tablesBytes(tables) > MAX_TABLES_BYTES) {
    const candidates = [0, 1].filter((index) => Object.keys(tables[index]).length > 0);
    if (candidates.length === 0) {
      warnings.push(`The default language pack alone exceeds ${MAX_TABLES_BYTES} bytes; it is kept.`);
      break;
    }
    const largest = candidates.reduce((best, index) => (tablesBytes([tables[index]]) > tablesBytes([tables[best]]) ? index : best));
    warnings.push(`Language tables exceed ${MAX_TABLES_BYTES} bytes together; the ${largest === 0 ? 'current' : 'base'} locale table was dropped.`);
    tables[largest] = {};
  }
  return { tables, warnings };
}
