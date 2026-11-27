import type { EditorAssociations } from '../board/boardResolution';
import { mergedBoardAssociations, type AssociationSettingsStore } from './editorAssociationsSettings';

/** Reads settings on every call, so the board editor always sees the current mapping. */
export function createAssociationsGetter(store: AssociationSettingsStore): () => EditorAssociations {
  return () => mergedBoardAssociations(store);
}
