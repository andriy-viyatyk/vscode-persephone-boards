// The one place that decides whether a page is a Persephone content host: an editor host whose board declares
// `editorKind: "content-host"`. `stream-host` never reaches an editor (resolution refuses it). Pure.
import type { BoardHostKind } from '../host/boardPanelHooks';
import type { BoardManifest } from './boardManifest';

export function isContentHost(kind: BoardHostKind, manifest: Pick<BoardManifest, 'editorKind'> | undefined): boolean {
  return kind === 'editor' && manifest?.editorKind === 'content-host';
}
