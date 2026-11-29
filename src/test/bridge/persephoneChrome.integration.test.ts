// `persephone.toolbar` / `statusBar` / `setStatusText` in a real webview (US-059): the fixture board declares every control type, and the
// test drives the chrome the way the agent does, through the page commands (`data-name` selectors that reach into the shadow root).
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardBridge } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { BRIDGE_METHODS, type BridgeServices } from '../../bridge/bridgeMethods';
import type { LivePage } from '../../debug/livePage';
import { PageCommandError } from '../../debug/pageCommandProtocol';
import { clickInPage, evalInPage, snapshotPage, typeInPage, waitForInPage } from '../../debug/pageCommands';
import { PageRegistry } from '../../debug/pageRegistry';
import { BoardHost } from '../../host/boardHost';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { createTestPermissions } from '../helpers/testPermissions';

const FIXTURES = path.resolve(__dirname, '../../../test-fixtures/boards');
const log = { info: () => undefined, warn: () => undefined };

async function waitFor<T>(read: () => T | undefined | Promise<T | undefined>, what: string, timeoutMs = 20000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof PageCommandError ? error.code : `other:${String(error)}`;
  }
  return 'none';
}

const control = (id: string): string => `[data-name="board-toolbar-control-${id}"]`;

interface Layout {
  host: boolean;
  style: boolean;
  top: number[];
  main: number[];
  bottom: number[];
  height: number;
  boardButtons: number;
}

suite('window.persephone toolbar and footer in a real webview', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let pages: PageRegistry;
  let globalDir: string;
  let page: LivePage;
  let baseline: Layout;

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-chrome-'));
    registry = new BoardRegistry(fixtureEnvironment([path.join(FIXTURES, 'persephone-chrome')], globalDir), log);
    await registry.refresh();
    pages = new PageRegistry();
    const services: BridgeServices = {
      state: new BoardStateStore(new FakeMemento()),
      settings: createFakeSettings(),
      themeKind: () => 'dark',
      permissions: createTestPermissions().service,
    };
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    host = new BoardHost(
      registry,
      extension.extensionUri,
      log,
      {
        attach: (panel, entry, _host, livePage) => {
          const bridge = new BoardBridge(panel.webview, entry, BRIDGE_METHODS, services, log, {
            onError: livePage ? (info) => livePage.recordBridgeError(info) : undefined,
          });
          return { dispose: () => bridge.dispose() };
        },
      },
      false,
      undefined,
      pages,
    );
    const entry = registry.list().find((candidate) => candidate.name === 'Fixture Persephone Chrome');
    assert.ok(entry);
    await host.open(entry);
    page = await waitFor(() => pages.forBoard(entry.key)[0], 'the page');
    await waitFor(() => (page.loaded ? true : undefined), 'the page to load');
    await waitFor(async () => ((await evalInPage(page, "typeof window.declare")).text === 'function' ? true : undefined), 'the fixture script');
  });

  suiteTeardown(async () => {
    host.dispose();
    pages.dispose();
    registry.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(globalDir, { recursive: true, force: true });
  });

  const evalText = async (code: string): Promise<string> => (await evalInPage(page, code)).text;
  const evalJson = async <T>(code: string): Promise<T> => JSON.parse(await evalText(`return JSON.stringify((function () { ${code} })())`)) as T;
  const actions = (): Promise<unknown[]> => evalJson<unknown[]>('return window.actions');
  const shadowJson = <T>(code: string): Promise<T> =>
    evalJson<T>(`const root = document.querySelector('persephone-board-chrome').shadowRoot; ${code}`);

  const measure = (): Promise<Layout> =>
    evalJson<Layout>(`
      const rect = (id) => { const box = document.getElementById(id).getBoundingClientRect(); return [Math.round(box.top), Math.round(box.bottom)]; };
      return {
        host: !!document.querySelector('persephone-board-chrome'),
        style: !!document.querySelector('style[data-persephone-chrome]'),
        top: rect('top'), main: rect('main'), bottom: rect('bottom'),
        height: window.innerHeight,
        boardButtons: document.querySelectorAll('button').length,
      };`);

  test('a board that has not declared anything has no chrome element, no style and an unchanged layout', async () => {
    baseline = await measure();
    assert.strictEqual(baseline.host, false);
    assert.strictEqual(baseline.style, false);
    assert.strictEqual(baseline.top[0], 0);
    assert.strictEqual(await evalText('typeof persephone.toolbar.set + typeof persephone.statusBar.update + typeof persephone.setStatusText'), 'functionfunctionfunction');
  });

  test('declaring shows both bars at 30px and reserves their space', async () => {
    await evalText('window.declare(); 1');
    await waitForInPage(page, { selector: control('refresh') });
    const shown = await measure();
    assert.strictEqual(shown.host, true);
    assert.strictEqual(shown.style, true);
    const bars = await shadowJson<{ toolbar: number; footer: number }>(
      `return { toolbar: root.querySelector('[data-name="board-toolbar"]').getBoundingClientRect().height,
                footer: root.querySelector('[data-name="board-status-bar"]').getBoundingClientRect().height };`,
    );
    assert.deepStrictEqual(bars, { toolbar: 30, footer: 30 });
    // `html, body { height: 100% }` + flex: the board's header starts below the toolbar and its footer ends above the footer.
    assert.strictEqual(shown.top[0], 30, 'the board header starts below the toolbar');
    assert.ok(Math.abs(shown.bottom[1] - (shown.height - 30)) <= 1, `the board footer ends above the footer (${shown.bottom[1]} of ${shown.height})`);
  });

  test('the chrome is isolated: board CSS, querySelectorAll and a wiped body do not touch it', async () => {
    const shown = await measure();
    assert.strictEqual(shown.boardButtons, baseline.boardButtons, 'document.querySelectorAll("button") does not see the controls');
    const background = await shadowJson<string>(`return getComputedStyle(root.querySelector('button')).backgroundColor;`);
    assert.notStrictEqual(background, 'rgb(255, 0, 0)', 'the board `button { }` rule must not restyle the chrome');
    const kept = await evalJson<boolean>(`
      const saved = document.body.innerHTML;
      document.body.innerHTML = '';
      const kept = document.querySelector('persephone-board-chrome').isConnected;
      document.body.innerHTML = saved;
      return kept;`);
    assert.strictEqual(kept, true);
  });

  test('the breadcrumb DOM order is the reading order (root first) and the current segment stays visible', async () => {
    const parts = await shadowJson<string[]>(`
      const crumb = root.querySelector('[data-name="board-toolbar-control-path"]');
      return Array.from(crumb.children).filter((el) => el.dataset.part !== 'separator').map((el) => el.textContent);`);
    assert.deepStrictEqual(parts, ['Root', 'a', 'b', 'c']);
    const visible = await shadowJson<boolean>(`
      const crumb = root.querySelector('[data-name="board-toolbar-control-path"]');
      const current = crumb.querySelector('[data-current]').getBoundingClientRect();
      const box = crumb.getBoundingClientRect();
      return current.right <= box.right + 1 && current.left >= box.left - 1;`);
    assert.strictEqual(visible, true);
    const { text } = await snapshotPage(page);
    assert.ok(text.indexOf('Root') < text.indexOf('"c"') || !text.includes('"c"'), 'the snapshot reads root before the current segment');
  });

  test('named icons outside the core set load lazily from one chrome-icons.json fetch; core and unknown names fall back to the circle', async () => {
    const shape = await waitFor(async () => {
      const result = await shadowJson<{ loaded: boolean; fetches: number }>(`
        const svg = root.querySelector('[data-name="board-toolbar-control-start"] svg');
        const loaded = !!svg && !svg.querySelector('circle');
        const fetches = performance.getEntriesByType('resource').filter((entry) => entry.name.endsWith('chrome-icons.json')).length;
        return { loaded, fetches };`);
      return result.loaded ? result : undefined;
    }, 'the home icon to replace the circle');
    assert.strictEqual(shape.fetches, 1, 'one fetch of the icon set per page');
    await evalText(`persephone.toolbar.update([{ id: 'start', icon: { name: 'no-such-icon' } }]); 1`);
    await evalText(`persephone.toolbar.update([{ id: 'start', icon: { name: 'home' } }]); 1`);
    const after = await shadowJson<number>(`return performance.getEntriesByType('resource').filter((entry) => entry.name.endsWith('chrome-icons.json')).length;`);
    assert.strictEqual(after, 1, 'still one fetch');
  });

  test('the snapshot lists the controls and the status items with refs', async () => {
    const { text } = await snapshotPage(page);
    for (const needle of ['button "Refresh" [e', 'text "12 items"', 'button "Save" [e']) {
      assert.ok(text.includes(needle), `missing ${needle} in:\n${text}`);
    }
  });

  test('the agent clicks, types and selects by data-name; every action reaches onAction', async () => {
    await clickInPage(page, control('refresh'));
    await clickInPage(page, control('live'));
    await typeInPage(page, control('mode'), 'Beta');
    await clickInPage(page, `${control('view')} [data-value="two"]`);
    await clickInPage(page, `${control('view')} [data-value="two"]`);
    await clickInPage(page, `${control('path')} [data-part="root"]`);
    await clickInPage(page, '[data-name="board-status-bar-item-save"]');
    assert.deepStrictEqual(await actions(), [
      ['toolbar', { id: 'refresh', type: 'button' }],
      ['toolbar', { id: 'live', type: 'toggle', value: true }],
      ['toolbar', { id: 'mode', type: 'select', value: 'b' }],
      ['toolbar', { id: 'view', type: 'segmented', value: 'two' }],
      ['toolbar', { id: 'path', type: 'breadcrumb', value: '' }],
      ['status', { id: 'save' }],
    ]);
  });

  test('input: the typing emit is debounced by 500 ms; the clear button emits at once', async () => {
    const before = (await actions()).length;
    await typeInPage(page, control('search'), 'abc');
    assert.strictEqual((await actions()).length, before, 'nothing yet');
    await waitFor(async () => ((await actions()).length > before ? true : undefined), 'the debounced input action');
    const all = await actions();
    assert.deepStrictEqual(all[all.length - 1], ['toolbar', { id: 'search', type: 'input', value: 'abc' }]);
    await clickInPage(page, '[data-name="board-toolbar-control-search-clear"]');
    const afterClear = await actions();
    assert.deepStrictEqual(afterClear[afterClear.length - 1], ['toolbar', { id: 'search', type: 'input', value: '' }]);
  });

  test('the "..." button opens the board-menu items; a disabled item cannot be clicked', async () => {
    assert.strictEqual(await errorCode(clickInPage(page, '[data-name="board-control-actions-one"]')), 'not-found', 'closed: no rows');
    await clickInPage(page, '[data-name="board-toolbar-more"]');
    assert.strictEqual(await errorCode(clickInPage(page, '[data-name="board-control-actions-two"]')), 'disabled');
    await clickInPage(page, '[data-name="board-control-actions-one"]');
    const all = await actions();
    assert.deepStrictEqual(all[all.length - 1], ['toolbar', { id: 'actions', type: 'menu', value: 'one' }]);
    assert.strictEqual(await errorCode(clickInPage(page, '[data-name="board-control-actions-one"]')), 'not-found', 'the pick closed the menu');
  });

  test('a hidden status item is not rendered until it is unhidden; the footer text is visible to waitFor', async () => {
    assert.strictEqual(await errorCode(clickInPage(page, '[data-name="board-status-bar-item-secret"]')), 'not-found');
    await evalText("persephone.statusBar.update('secret', { hidden: false }); 1");
    await waitForInPage(page, { selector: '[data-name="board-status-bar-item-secret"]' });
    await waitForInPage(page, { text: 'ready' });
  });

  test('clearing both catalogs and both texts removes everything and restores the original layout', async () => {
    await evalText('window.clearAll(); 1');
    const cleared = await measure();
    assert.deepStrictEqual(cleared, baseline);
  });
});
