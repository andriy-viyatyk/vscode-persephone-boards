// One job: mark what came out of a board's exposed model (`pages["pN"].app...`) as untrusted data. Pure. Done on the
// whole call result, not inside the remote proxy, because wrapping inside the proxy would corrupt mid-path reads
// (`app.config.theme`). An error stays an error (the node's `$help` carries its own origin note).
import type { ICallResult, PathSegment } from './aiVisionLoader';
import { markPageContent } from './pageContent';

/** The page id when the path goes through `pages["pN"].app` (under `boards` or `boards["x"]`), else `undefined`. */
export function appPageIdOf(segments: readonly PathSegment[]): string | undefined {
  for (let i = 0; i + 2 < segments.length; i++) {
    const pages = segments[i];
    const index = segments[i + 1];
    const app = segments[i + 2];
    if (pages.type === 'member' && pages.name === 'pages' && index.type === 'index' && app.type === 'member' && app.name === 'app') {
      return String(index.key);
    }
  }
  return undefined;
}

export type AppPageLookup = (pageId: string) => { id: string; board: string } | undefined;

/** `{ page, untrusted, board, value }` in place of `result` for a path under a page's `app`; any other result is returned as is. */
export function markAppResult(result: ICallResult, segments: readonly PathSegment[], lookup?: AppPageLookup): ICallResult {
  const pageId = appPageIdOf(segments);
  if (pageId === undefined || result.error !== undefined) {
    return result;
  }
  const page = lookup?.(pageId) ?? { id: pageId, board: '' };
  return { ...result, result: markPageContent(page, { value: result.result === undefined ? null : result.result }) };
}
