// One job: the `<head>` fragment that carries a board page's `window.persephone` boot block (locale, message tables, theme
// kind, load warnings), built at page build time. Reads the packs of the board's `languages` declaration with
// `vscode.workspace.fs`; warnings go to the output log and, through the block, to the page's debug buffer.
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { buildPersephoneBootBlock } from '../bridge/persephoneBoot';
import type { ThemeKind } from '../bridge/protocol';
import { normalizeLocaleCode } from '../i18n/localeCode';
import { MAX_PACK_FILE_BYTES, loadBoardI18n, type BoardPackReader, type PackRead } from './boardI18nLoader';

const decoder = new TextDecoder('utf-8');

/** Pack codes come from the locale and the manifest; keep anything path-like out of the file name. */
const SAFE_CODE = /^[A-Za-z0-9-]+$/;

export function createFsPackReader(boardFolder: vscode.Uri): BoardPackReader {
  return {
    async read(folder: string, code: string): Promise<PackRead> {
      if (!SAFE_CODE.test(code)) {
        return { kind: 'missing' };
      }
      const uri = vscode.Uri.joinPath(boardFolder, ...folder.split('/'), `${code}.json`);
      try {
        const stat = await vscode.workspace.fs.stat(uri);
        if (stat.size > MAX_PACK_FILE_BYTES) {
          return { kind: 'too-large' };
        }
        return { kind: 'ok', text: decoder.decode(await vscode.workspace.fs.readFile(uri)) };
      } catch {
        return { kind: 'missing' };
      }
    },
  };
}

export interface PersephoneBootOptions {
  /** `vscode.env.language`. */
  language: () => string;
  themeKind: () => ThemeKind;
  log: { warn(message: string): void };
}

/** The boot block for one page build. Never throws: a failure leaves the page without tables (and says why in the log). */
export function createPersephoneBootFragment(options: PersephoneBootOptions): (entry: BoardEntry) => Promise<string> {
  return async (entry) => {
    const locale = normalizeLocaleCode(options.language()) || 'en';
    let loaded: Awaited<ReturnType<typeof loadBoardI18n>>;
    try {
      loaded = await loadBoardI18n({
        locale,
        languages: entry.manifest?.manifest.languages,
        reader: createFsPackReader(entry.folder),
      });
    } catch (error) {
      loaded = {
        tables: [{}, {}, {}],
        warnings: [`language packs could not be loaded: ${error instanceof Error ? error.message : String(error)}`],
      };
    }
    const warnings = loaded.warnings.map((warning) => `Board "${entry.name}": ${warning}`);
    for (const warning of warnings) {
      options.log.warn(warning);
    }
    return buildPersephoneBootBlock({ locale, tables: loaded.tables, themeKind: options.themeKind(), warnings });
  };
}
