// One job: reload one live page for the agent, and reopen a tab whose manifest changed (a reload re-reads only
// index.html, so permission, file mask and settings changes need a new page).
import type { BoardEntry } from '../../board/boardEntry';
import type { BoardRegistry } from '../../board/boardRegistry';
import type { PageRegistry } from '../../debug/pageRegistry';
import type { BoardHost } from '../../host/boardHost';
import type { PageReloadOutcome } from '../nodes/pagesNode';
import { pollUntil } from '../pollUntil';
import { UI_TIMEOUT_MS } from '../withTimeout';
import { REAL_TIMERS, waitWithTimeout, type Timers } from '../waitFor';
import { isOpenable } from '../../board/boardOpenability';

/** How long to wait for a page to say hello after a reload or open. */
export const LOADED_WAIT_MS = 3000;

export interface PageReloaderDeps {
  pages: PageRegistry;
  registry: BoardRegistry;
  host: Pick<BoardHost, 'get' | 'open'>;
  timers?: Timers;
}

export interface PageReloader {
  reloadPage(id: string): Promise<PageReloadOutcome>;
}

function manifestSignature(entry: BoardEntry): string {
  return `${entry.status}|${JSON.stringify(entry.manifest?.raw ?? null)}`;
}

export function createPageReloader(deps: PageReloaderDeps): PageReloader {
  const timers = deps.timers ?? REAL_TIMERS;
  return {
    async reloadPage(id) {
      const page = deps.pages.get(id);
      if (!page) {
        throw new Error(`No live page ${JSON.stringify(id)}.`);
      }
      const key = page.entry.key;
      const fresh = deps.registry.get(key);
      const manifestChanged = fresh !== undefined && manifestSignature(fresh) !== manifestSignature(page.entry);
      if (manifestChanged && page.kind === 'tab' && isOpenable(fresh)) {
        const before = new Set(deps.pages.forBoard(key).map((candidate) => candidate.id));
        deps.host.get(key)?.dispose();
        await waitWithTimeout(deps.host.open(fresh), UI_TIMEOUT_MS, timers);
        const reopened = deps.pages.forBoard(key).find((candidate) => !before.has(candidate.id));
        if (reopened) {
          await pollUntil(() => reopened.loaded, LOADED_WAIT_MS, timers);
        }
        return { loaded: reopened?.loaded ?? false, reopened: true, pageId: reopened?.id, manifestChanged: true };
      }
      await page.reload('toast');
      await pollUntil(() => page.loaded || page.closed, LOADED_WAIT_MS, timers);
      return { loaded: page.loaded, ...(manifestChanged ? { manifestChanged: true } : {}) };
    },
  };
}
