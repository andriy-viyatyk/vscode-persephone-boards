import * as assert from 'assert';
import * as vscode from 'vscode';
import type { BoardHostContext, BoardPanelHooks } from '../../host/boardPanelHooks';
import { BoardWebviewSession } from '../../host/boardWebviewSession';
import type { LivePage } from '../../debug/livePage';
import { PageRegistry } from '../../debug/pageRegistry';
import { LivePanelRegistry } from '../../host/livePanelRegistry';
import { FakeWebview, boardEntryAt, makeBoardFolder } from '../helpers/fakeWebview';

const extensionUri = vscode.Uri.file(process.cwd());
const log = { warn: () => undefined };

suite('BoardWebviewSession', () => {
  const entry = boardEntryAt(makeBoardFolder('session'), 'board-a', 'Board A');

  function setup(options: { beforeLoad?: BoardPanelHooks['beforeLoad'] } = {}) {
    const webview = new FakeWebview();
    const livePanels = new LivePanelRegistry();
    const pages = new PageRegistry();
    const visibility = { visible: true, onDidChange: () => ({ dispose: () => undefined }) };
    const seen = { attachTargets: [] as { visibility?: unknown }[], attachPages: [] as unknown[], attachHosts: [] as BoardHostContext[], beforeLoad: [] as BoardHostContext[], heads: [] as BoardHostContext[], attachDisposed: 0 };
    const hooks: BoardPanelHooks = {
      beforeLoad: async (_entry, host) => {
        seen.beforeLoad.push(host);
        await options.beforeLoad?.(_entry, host);
      },
      headFragments: (_entry, host) => {
        seen.heads.push(host);
        return [];
      },
      attach: (target, _entry, host, page) => {
        seen.attachTargets.push(target);
        seen.attachPages.push(page);
        seen.attachHosts.push(host);
        return { dispose: () => void seen.attachDisposed++ };
      },
    };
    const session = new BoardWebviewSession({
      webview: webview as unknown as vscode.Webview,
      entry,
      context: { extensionUri, hooks, livePanels, pages, log },
      host: (mode) => ({ kind: 'view', slot: 'sidebar1', mode }),
      initialMode: 'ask-again',
      visibility,
    });
    return { webview, livePanels, pages, visibility, seen, session };
  }

  test('first reload shows the waiting page while beforeLoad is pending, then the board', async () => {
    let release: () => void = () => undefined;
    const { webview, session } = setup({ beforeLoad: () => new Promise<void>((resolve) => (release = resolve)) });
    const loading = session.reload();
    assert.strictEqual(webview.htmlHistory.length, 1);
    assert.match(webview.html, /Waiting for your answer/);
    release();
    await loading;
    assert.strictEqual(webview.htmlHistory.length, 2);
    assert.match(webview.html, /board-key/);
    session.dispose();
  });

  test('the initial mode applies once, then ask; the host context reaches attach, beforeLoad and headFragments', async () => {
    const { seen, session } = setup();
    await session.reload();
    await session.reload();
    assert.deepStrictEqual(seen.beforeLoad.map((host) => host.mode), ['ask-again', 'ask']);
    assert.deepStrictEqual(seen.heads.map((host) => host.kind), ['view', 'view']);
    assert.strictEqual(seen.attachHosts[0].kind, 'view');
    assert.strictEqual((seen.attachHosts[0] as { slot: string }).slot, 'sidebar1');
    await session.reload('silent');
    assert.strictEqual(seen.beforeLoad[2].mode, 'silent');
    session.dispose();
  });

  test('dispose disposes attach and the live registration, is idempotent, and later reloads assign nothing', async () => {
    const { webview, livePanels, seen, session } = setup();
    await session.reload();
    assert.strictEqual(livePanels.size, 1);
    let fired = 0;
    session.onDidDispose(() => fired++);
    session.dispose();
    session.dispose();
    assert.strictEqual(seen.attachDisposed, 1);
    assert.strictEqual(fired, 1);
    assert.strictEqual(livePanels.size, 0);
    const count = webview.htmlHistory.length;
    await session.reload();
    await livePanels.reloadWhere(() => true, 'silent');
    assert.strictEqual(webview.htmlHistory.length, count);
  });

  test('a dispose while the page loads keeps the waiting page', async () => {
    let release: () => void = () => undefined;
    const { webview, session } = setup({ beforeLoad: () => new Promise<void>((resolve) => (release = resolve)) });
    const loading = session.reload();
    session.dispose();
    release();
    await loading;
    assert.strictEqual(webview.htmlHistory.length, 1);
  });

  test('a permission change reloads the live session through the registry', async () => {
    const { webview, livePanels, session } = setup();
    await session.reload();
    const count = webview.htmlHistory.length;
    await livePanels.reloadWhere((candidate) => candidate.id === 'board-a', 'silent');
    assert.strictEqual(webview.htmlHistory.length, count + 1);
    session.dispose();
  });

  test('the session registers a page of the host kind, with slot and visibility; attach receives it', () => {
    const { pages, visibility, seen, session } = setup();
    const [page] = pages.list();
    assert.ok(page);
    assert.strictEqual(page.kind, 'view');
    assert.strictEqual(page.slot, 'sidebar1');
    assert.strictEqual(page.entry, entry);
    assert.strictEqual(page.file, undefined);
    assert.strictEqual(page.visible, true);
    visibility.visible = false;
    assert.strictEqual(page.visible, false);
    assert.strictEqual(seen.attachPages[0], page as LivePage);
    assert.strictEqual(seen.attachTargets[0]?.visibility, visibility, 'attach receives the visibility source');
    session.dispose();
  });

  test('noteReload happens at the html assignment, not while beforeLoad is pending', async () => {
    let release: () => void = () => undefined;
    let hold = true;
    const { webview, pages, session } = setup({
      beforeLoad: () => (hold ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve()),
    });
    const [page] = pages.list();
    const notes: number[] = [];
    const original = page.noteReload.bind(page);
    page.noteReload = () => {
      notes.push(webview.htmlHistory.length);
      original();
    };
    const loading = session.reload();
    assert.deepStrictEqual(notes, []);
    hold = false;
    release();
    await loading;
    assert.deepStrictEqual(notes, [1]); // only the waiting page was assigned so far
    assert.strictEqual(webview.htmlHistory.length, 2);
    await session.reload(); // every build restarts the page, so every assignment is noted
    assert.deepStrictEqual(notes, [1, 2]);
    session.dispose();
  });

  test('dispose removes the page from the registry', async () => {
    const { pages, session } = setup();
    await session.reload();
    assert.strictEqual(pages.list().length, 1);
    session.dispose();
    assert.strictEqual(pages.list().length, 0);
    assert.strictEqual(pages.wasClosed('p1'), true);
  });
});
