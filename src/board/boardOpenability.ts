// One answer to "can this board open, and if not why": replaces the status / index.html test that
// used to be copied into every caller. Pure: no `vscode` import.
import type { BoardEntry } from './boardEntry';

/** The reason the board cannot open, or undefined when it can. Order: invalid manifest, incompatible, no index.html. */
export function boardOpenBlocker(
  entry: Pick<BoardEntry, 'status' | 'error' | 'incompatible' | 'hasEntryHtml' | 'manifest'>,
): string | undefined {
  if (entry.status !== 'ok' || !entry.manifest) {
    return entry.error ?? 'The manifest is invalid';
  }
  if (entry.incompatible) {
    return entry.incompatible;
  }
  if (!entry.hasEntryHtml) {
    return 'index.html is missing';
  }
  return undefined;
}

export function isOpenable(entry: Parameters<typeof boardOpenBlocker>[0]): boolean {
  return boardOpenBlocker(entry) === undefined;
}
