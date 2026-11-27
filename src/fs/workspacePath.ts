// The board path of a document in the workspace grammar. Pure: no `vscode` import.
import { isCaseInsensitive, isInside, type FsRoot, type PathPlatform, type UriParts } from './boardPaths';

/**
 * Relative to the containing workspace folder ("doc/notes.md"), prefixed with the folder name when several folders
 * are open. Undefined when the file is outside every folder (nested folders: the deepest wins).
 */
export function documentBoardPath(
  uri: UriParts,
  folders: readonly Pick<FsRoot, 'name' | 'uri'>[],
  platform: PathPlatform = process.platform,
): string | undefined {
  const caseInsensitive = isCaseInsensitive(platform);
  let best: { name: string; length: number } | undefined;
  for (const folder of folders) {
    const same = folder.uri.scheme === uri.scheme && folder.uri.authority === uri.authority;
    if (same && isInside(uri.path, folder.uri.path, { caseInsensitive })) {
      const length = folder.uri.path.replace(/\/+$/, '').length;
      if (!best || length > best.length) {
        best = { name: folder.name, length };
      }
    }
  }
  if (!best) {
    return undefined;
  }
  const relative = uri.path.slice(best.length).split('/').filter(Boolean).join('/');
  if (relative === '') {
    return undefined; // the folder itself is not a file
  }
  return folders.length > 1 ? `${best.name}/${relative}` : relative;
}
