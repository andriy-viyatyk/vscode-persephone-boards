// One job: which of the two board custom editors hosts a board. A `simple` board reads its file itself (it gets a path),
// so it runs in the read-only binary editor, which needs no text document; any other kind needs the text editor.
// Pure: no `vscode` import.
import type { BoardManifest } from './boardManifest';

export const TEXT_EDITOR_VIEW_TYPE = 'persephoneBoards.editor';
export const BINARY_EDITOR_VIEW_TYPE = 'persephoneBoards.binaryEditor';

/** The part of a board entry the routing reads. */
export interface ViewTypeCandidate {
  manifest?: { manifest: Pick<BoardManifest, 'editorKind' | 'editorPriority' | 'fileMasks'> };
}

export function isBoardEditorViewType(id: string | undefined): boolean {
  return id === TEXT_EDITOR_VIEW_TYPE || id === BINARY_EDITOR_VIEW_TYPE;
}

export function viewTypeForBoard(entry: ViewTypeCandidate): string {
  return entry.manifest?.manifest.editorKind === 'simple' ? BINARY_EDITOR_VIEW_TYPE : TEXT_EDITOR_VIEW_TYPE;
}

/**
 * The view type for a mask: the kind of the `editorPriority` winner among the entries that list the mask. A tie across
 * kinds picks the text editor (the only one that can host a content-host board). No entry lists the mask: text editor.
 */
export function viewTypeForMask(entries: readonly ViewTypeCandidate[], mask: string): string {
  const wanted = mask.toLowerCase();
  const listing = entries.filter((entry) => entry.manifest?.manifest.fileMasks.some((candidate) => candidate.toLowerCase() === wanted));
  if (listing.length === 0) {
    return TEXT_EDITOR_VIEW_TYPE;
  }
  const priority = (entry: ViewTypeCandidate): number => entry.manifest?.manifest.editorPriority ?? 0;
  const top = Math.max(...listing.map(priority));
  const kinds = new Set(listing.filter((entry) => priority(entry) === top).map(viewTypeForBoard));
  return kinds.size === 1 ? [...kinds][0] : TEXT_EDITOR_VIEW_TYPE;
}
