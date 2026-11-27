import * as assert from 'assert';
import * as vscode from 'vscode';
import type { BoardHostContext, BoardPanelHooks } from '../../host/boardPanelHooks';
import { BoardWebviewSession } from '../../host/boardWebviewSession';
import { LivePanelRegistry } from '../../host/livePanelRegistry';
import { FakeWebview, boardEntryAt, makeBoardFolder } from '../helpers/fakeWebview';

const extensionUri = vscode.Uri.file(process.cwd());
const log = { warn: () => undefined };

suite('BoardWebviewSession', () => {
  const entry = boardEntryAt(makeBoardFolder('session'), 'board-a', 'Board A');

  function setup(options: { beforeLoad?: BoardPanelHooks['beforeLoad'] } = {}) {
    const webview = new FakeWebview();
    const livePanels = new LivePanelRegistry();
    const seen = { attachHosts: [] as BoardHostContext[], beforeLoad: [] as BoardHostContext[], heads: [] as BoardHostContext[], attachDisposed: 0 };
    const hooks: BoardPanelHooks = {
      beforeLoad: async (_entry, host) => {
        seen.beforeLoad.push(host);
        await options.beforeLoad?.(_entry, host);
      },
      headFragments: (_entry, host) => {
        seen.heads.push(host);
        return [];
      },
      attach: (_target, _entry, host) => {
        seen.attachHosts.push(host);
        return { dispose: () => void seen.attachDisposed++ };
      },
    };
    const session = new BoardWebviewSession({
      webview: webview as unknown as vscode.Webview,
      entry,
      context: { extensionUri, hooks, livePanels, log },
      host: (mode) => ({ kind: 'view', slot: 'sidebar1', mode }),
      initialMode: 'ask-again',
    });
    return { webview, livePanels, seen, session };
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
});
