// One job: is a board folder already a listed board? Pure: no `vscode` import.
import type { BoardEntry } from './boardEntry';

export type ListedBoard = Pick<BoardEntry, 'key' | 'id' | 'status'>;

/**
 * Installed means: some listed entry has the folder's key (valid or not), or `identity` (`author/name`) is defined and a
 * valid listed entry has the same identity (a copy installed earlier).
 */
export function isBoardInstalled(candidate: { folderKey: string; identity?: string }, listed: readonly ListedBoard[]): boolean {
  return listed.some((entry) => entry.key === candidate.folderKey || (candidate.identity !== undefined && entry.status === 'ok' && entry.id === candidate.identity));
}
