// One job: the `vscode` side of the `pages` node: `PageRegistry` records, console reads and the US-028 page commands.
import type * as vscode from 'vscode';
import type { DebugLevel } from '../../debug/debugProtocol';
import type { HostEntryKind } from '../../debug/debugBuffer';
import type { LivePage } from '../../debug/livePage';
import type { PageRegistry } from '../../debug/pageRegistry';
import { checkInPage, clickInPage, evalInPage, pressKeyInPage, selectInPage, snapshotPage, typeInPage, waitForInPage } from '../../debug/pageCommands';
import type { ConsoleRead, PageRecord, PagesPort } from '../nodes/pagesNode';
import { createPageShotPort } from './pageShotPort';
import type { PageReloader } from './pageReloader';
import { workspacePathOf } from './targetResolver';

function fileLabel(uri: vscode.Uri): string {
  return workspacePathOf(uri) ?? (uri.scheme === 'file' ? uri.fsPath : uri.toString());
}

export function recordOfPage(page: LivePage): PageRecord {
  const record: PageRecord = {
    id: page.id,
    boardKey: page.entry.key,
    board: page.entry.name,
    boardId: page.entry.id,
    kind: page.kind,
    visible: page.visible,
    loaded: page.loaded,
    errorCount: page.read({ minLevel: 'error' }).entries.filter((entry) => entry.level === 'error').length,
    app: page.app.exposed,
  };
  if (record.app) {
    record.appVersion = page.app.version;
  }
  if (page.file) {
    record.file = fileLabel(page.file);
  }
  if (page.slot !== undefined) {
    record.slot = page.slot;
  }
  return record;
}

export interface VsCodePagesPortDeps {
  pages: PageRegistry;
  reloader: PageReloader;
}

export function createVsCodePagesPort(deps: VsCodePagesPortDeps): PagesPort {
  const { pages } = deps;
  const page = (id: string): LivePage => {
    const found = pages.get(id);
    if (!found) {
      throw new Error(`No live page ${JSON.stringify(id)}.`);
    }
    return found;
  };
  return {
    list: (boardKey) => (boardKey === undefined ? pages.list() : pages.forBoard(boardKey)).map(recordOfPage),
    get: (id) => {
      const found = pages.get(id);
      return found ? recordOfPage(found) : undefined;
    },
    wasClosed: (id) => pages.wasClosed(id),
    console: (id, query): ConsoleRead => {
      const result = page(id).read({
        minLevel: query.minLevel as DebugLevel | undefined,
        sinceSeq: query.sinceSeq,
        kinds: query.kinds as HostEntryKind[] | undefined,
        limit: query.limit,
      });
      return {
        entries: result.entries.map((entry) => ({
          seq: entry.seq,
          time: entry.time,
          kind: entry.kind,
          level: entry.level,
          text: entry.text,
          repeat: entry.repeat,
          ...(entry.stack !== undefined ? { stack: entry.stack } : {}),
          ...(entry.source !== undefined ? { source: entry.source } : {}),
        })),
        nextSeq: result.nextSeq,
        dropped: result.dropped,
        suppressed: result.suppressed,
        reloads: result.reloads,
        loaded: result.loaded,
      };
    },
    snapshot: (id, args) => snapshotPage(page(id), args),
    click: (id, target, options) => clickInPage(page(id), target, options),
    type: (id, target, text, options) => typeInPage(page(id), target, text, options),
    pressKey: (id, key, options) => pressKeyInPage(page(id), key, options),
    select: (id, target, values) => selectInPage(page(id), target, values),
    check: (id, target) => checkInPage(page(id), target, true),
    uncheck: (id, target) => checkInPage(page(id), target, false),
    waitFor: (id, args) => waitForInPage(page(id), args),
    eval: (id, code, options) => evalInPage(page(id), code, options),
    screenshot: createPageShotPort(pages),
    reload: (id) => deps.reloader.reloadPage(id),
    app: (id) => pages.get(id)?.app.proxy,
    frameOf: (id) => {
      const found = page(id);
      return { ...(found.build !== undefined ? { build: found.build } : {}), visible: found.visible, loaded: found.loaded };
    },
  };
}
