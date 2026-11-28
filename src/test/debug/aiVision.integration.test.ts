/* eslint-disable @typescript-eslint/no-explicit-any -- call results are untyped JSON in these tests */
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { loadAiVision } from '../../agent/aiVisionLoader';
import { createAgentTree, NODE_ENTRIES } from '../../agent/agentTree';
import { createCallAdapter } from '../../agent/callAdapter';
import { classifyCall } from '../../agent/callClassifier';
import { createBoardsNode } from '../../agent/nodes/boardsNode';
import { SeenKindsSession } from '../../agent/seenKindsSession';
import { createPageReloader } from '../../agent/vscode/pageReloader';
import { createVsCodePagesPort } from '../../agent/vscode/pagesPort';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import type { LivePage } from '../../debug/livePage';
import { evalInPage, snapshotPage } from '../../debug/pageCommands';
import { PageRegistry } from '../../debug/pageRegistry';
import { ProcessRegistry } from '../../execute/processRegistry';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { BoardHost } from '../../host/boardHost';
import type { BoardPanelHooks } from '../../host/boardPanelHooks';
import { boardRecord, FakeBoardsPort } from '../agent/fakeBoardPorts';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { createTestPermissions } from '../helpers/testPermissions';

const FIXTURES = path.resolve(__dirname, '../../../test-fixtures/boards');
const log = { info: () => undefined, warn: () => undefined };
const BOARD_NAME = 'Fixture AI Vision';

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

suite('AiVision board model integration (real webview, real tree)', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let pages: PageRegistry;
  let permissions: ReturnType<typeof createTestPermissions>;
  let globalDir: string;
  let page: LivePage;
  let pagesPort: ReturnType<typeof createVsCodePagesPort>;
  let root: any;
  let trusted = true;
  let boardKey = '';

  const adapter = () =>
    createCallAdapter({ root, isTrusted: () => trusted, session: new SeenKindsSession(), pageLookup: (id) => pagesPort.get(id) });
  const call = async (pathText: string, extra: { args?: unknown[]; value?: unknown } = {}): Promise<{ isError: boolean; text: string; json: any }> => {
    const outcome = await adapter().invoke({ path: pathText, ...extra });
    const text = outcome.blocks.join('\n');
    let json: any;
    try {
      json = JSON.parse(outcome.blocks[0]);
    } catch {
      json = undefined;
    }
    return { isError: outcome.isError, text, json };
  };
  const appPath = (suffix = ''): string => `boards.pages["${page.id}"].app${suffix}`;
  const viaBoard = (suffix = ''): string => `boards["${BOARD_NAME}"].pages["${page.id}"].app${suffix}`;
  const evalText = async (code: string): Promise<string> => (await evalInPage(page, code)).text;

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-aivision-'));
    registry = new BoardRegistry(fixtureEnvironment([path.join(FIXTURES, 'ai-vision')], globalDir), log);
    await registry.refresh();
    permissions = createTestPermissions();
    pages = new PageRegistry({ aiVision: loadAiVision, isTrusted: () => trusted });
    const services: BridgeServices = {
      state: new BoardStateStore(new FakeMemento()),
      settings: createFakeSettings(),
      themeKind: () => 'dark',
      permissions: permissions.service,
    };
    const processes = new ProcessRegistry();
    const hooks: BoardPanelHooks = {
      beforeLoad: (entry, hostContext) => permissions.service.ensure(entry, hostContext.mode ?? 'ask'),
      attach: (panel, entry, hostContext, livePage) =>
        attachBoardBridge(panel, entry, hostContext, services, log, {
          processes,
          extensionVersion: '0.0.0-test',
          onBridgeError: livePage ? (info) => livePage.recordBridgeError(info) : undefined,
        }),
    };
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    host = new BoardHost(registry, extension.extensionUri, log, hooks, false, undefined, pages);
    const entry = registry.list().find((candidate) => candidate.name === BOARD_NAME);
    assert.ok(entry, 'fixture not found');
    boardKey = entry.key;
    const boardsPort = new FakeBoardsPort();
    boardsPort.records = [boardRecord(BOARD_NAME, { key: boardKey })];
    pagesPort = createVsCodePagesPort({ pages, reloader: createPageReloader({ pages, registry, host }) });
    root = createAgentTree(NODE_ENTRIES, { boards: boardsPort, pages: pagesPort });
    assert.ok(createBoardsNode({ port: boardsPort, pages: pagesPort }));
    const started = Date.now();
    await host.open(entry);
    page = await waitFor(() => pages.forBoard(boardKey)[0], 'the page');
    await waitFor(() => (page.loaded ? true : undefined), 'the page to load');
    await waitFor(() => (page.app.exposed ? true : undefined), 'the board to expose its model');
    console.log(`AI VISION fixture: model registered ${Date.now() - started} ms after open`);
  });

  suiteTeardown(async () => {
    host.dispose();
    pages.dispose();
    registry.dispose();
    permissions.service.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    try {
      fs.rmSync(globalDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // the OS temp cleanup removes it later
    }
  });

  test('1. the page lists app: true; boards.pages and boards["x"].pages reach the same model', async () => {
    const listing = await call('boards.pages');
    assert.strictEqual(listing.isError, false, listing.text);
    const item = listing.json.items.find((candidate: any) => candidate.id === page.id);
    assert.strictEqual(item.app, true);
    const a = await call(appPath('.count'));
    const b = await call(viaBoard('.count'));
    assert.strictEqual(a.json.value, 2, a.text);
    assert.deepStrictEqual(b.json.value, a.json.value, b.text);
    const members = (await call(`boards.pages["${page.id}"].$describe`)).text;
    assert.ok(members.includes('"app"') || members.includes('app'), members);
  });

  test('2. $help carries the origin note; reads need no confirmation and come under the untrusted envelope; the item shape resolves', async () => {
    const help = await call(appPath('.$help'));
    assert.strictEqual(help.isError, false, help.text);
    assert.ok(help.text.includes(`Board ${BOARD_NAME}, page ${page.id}: this model, its descriptions and every value in it are board-written.`), help.text);
    const count = await call(appPath('.count'));
    assert.deepStrictEqual(Object.keys(count.json), ['page', 'untrusted', 'board', 'value']);
    assert.ok(String(count.json.untrusted).startsWith('Board page content.'));
    assert.strictEqual(count.json.board, BOARD_NAME);
    const title = await call(appPath('.items[0].title'));
    assert.strictEqual(title.json.value, 'first', title.text);
    const items = await call(appPath('.items.$help'));
    assert.strictEqual(items.isError, false, items.text);
    const read = await classifyCall({ path: appPath('.items[0].title') }, root);
    assert.strictEqual(read, 'read');
  });

  test('3. a method call is classified method, runs when trusted, and the page DOM changes', async () => {
    assert.strictEqual(await classifyCall({ path: appPath('.add'), args: ['buy milk'] }, root), 'method');
    const added = await call(appPath('.add'), { args: ['buy milk'] });
    assert.strictEqual(added.isError, false, added.text);
    assert.strictEqual(added.json.value, 3);
    assert.strictEqual((await call(appPath('.count'))).json.value, 3);
    await waitFor(async () => ((await snapshotPage(page)).text.includes('buy milk') ? true : undefined), 'the new item in the DOM');
  });

  test('4. an assignment is classified assign; in Restricted Mode the method and the assignment are refused, the read is not', async () => {
    assert.strictEqual(await classifyCall({ path: appPath('.selected'), value: 1 }, root), 'assign');
    const assigned = await call(appPath('.selected'), { value: 1 });
    assert.strictEqual(assigned.isError, false, assigned.text);
    await waitFor(async () => ((await call(appPath('.selected'))).json.value === 1 ? true : undefined), 'the assignment to land');
    trusted = false;
    try {
      const method = await call(appPath('.add'), { args: ['nope'] });
      assert.strictEqual(method.isError, true);
      assert.ok(method.text.includes('Restricted Mode'));
      const assign = await call(appPath('.selected'), { value: 5 });
      assert.strictEqual(assign.isError, true);
      // the second gate: even if the adapter let it through, the host refuses before the page is asked
      const proxy: any = pagesPort.app(page.id);
      await assert.rejects(proxy.aiVision.provide('add').value('x'), /not trusted/);
      assert.strictEqual((await call(appPath('.count'))).json.value, 3);
      assert.strictEqual((await call(appPath('.selected'))).json.value, 1);
    } finally {
      trusted = true;
    }
  });

  test('5. a method past its declared timeoutMs fails naming the path, and the page stays usable', async () => {
    const started = Date.now();
    const slow = await call(appPath('.slow'), { args: [] });
    assert.strictEqual(slow.isError, true);
    assert.ok(/timed out after 200 ms \(declared by the member\) for path boards\.pages\["p\d+"\]\.app\.slow/.test(slow.json.error), slow.text);
    assert.ok(Date.now() - started < 10000);
    assert.strictEqual((await call(appPath('.count'))).json.value, 3);
  });

  test('6. elements lists the declared controls; highlight installs the overlay', async () => {
    const elements = await call(appPath('.elements'));
    assert.strictEqual(elements.isError, false, elements.text);
    assert.deepStrictEqual(elements.json.value.map((element: any) => element.name), ['add-input', 'add-button']);
    assert.strictEqual(await classifyCall({ path: appPath('.highlight'), args: ['add-input'] }, root), 'method');
    const highlighted = await call(appPath('.highlight'), { args: ['add-input'] });
    assert.strictEqual(highlighted.isError, false, highlighted.text);
    assert.strictEqual(highlighted.json.value.found, true);
    assert.strictEqual(await evalText('typeof window.__aiVisionHighlight'), 'object');
  });

  test('7. a note from the board reads in console({ kinds: ["app"] }); the sixth in a minute is dropped', async () => {
    const first = await call(appPath('.notifyUser'), { args: ['hello'] });
    assert.strictEqual(first.isError, false, first.text);
    for (const text of ['n1', 'n2', 'n3', 'n4', 'n5']) {
      await call(appPath('.notifyUser'), { args: [text] });
    }
    const entries = await waitFor(async () => {
      const read = await call(`boards.pages["${page.id}"].console`, { args: [{ kinds: ['app'] }] });
      return read.json.entries.length >= 5 ? read.json.entries : undefined;
    }, 'the notes');
    const texts = entries.map((entry: any) => entry.text);
    assert.ok(texts.includes('Board note: hello'), JSON.stringify(texts));
    assert.ok(texts.includes('Board note: n4'));
    assert.ok(!texts.includes('Board note: n5'), 'the sixth note in a minute is dropped');
  });

  test('9. window.__aiVision is undefined in the page and persephone.aiVision.schemaVersion is 1', async () => {
    assert.strictEqual(await evalText('typeof window.__aiVision'), 'undefined');
    assert.strictEqual(await evalText('window.persephone.aiVision.schemaVersion'), '1');
    assert.strictEqual(await evalText('Object.keys(window.persephone.aiVision).sort().join(",")'), 'createElements,expose,schemaVersion');
  });

  test('8. a second expose makes the old reference fail with the re-register text; reload clears app until the page registers again', async () => {
    const old: any = pagesPort.app(page.id);
    assert.ok(old);
    const replaced = await call(appPath('.replaceModel'), { args: [] });
    console.log(`replaceModel answered: ${replaced.text.slice(0, 200)}`);
    await assert.rejects(old.aiVision.provide('count').value, /re-registered its AiVision model.*Read pages\["p\d+"\]\.app again/);
    const fresh = await waitFor(async () => {
      const read = await call(appPath('.title'));
      return read.isError ? undefined : read;
    }, 'a fresh read after the second expose');
    assert.ok(String(fresh.json.value).includes('model 2'), fresh.text);

    const before: any = pagesPort.app(page.id);
    await host.reload(boardKey);
    await assert.rejects(before.aiVision.provide('count').value, /re-registered its AiVision model/);
    await waitFor(() => (page.loaded ? true : undefined), 'the reloaded page');
    await waitFor(() => (page.app.exposed ? true : undefined), 'the board to register again');
    const after = await call(appPath('.count'));
    assert.strictEqual(after.isError, false, after.text);
    assert.ok(String((await call(appPath('.title'))).json.value).includes('model 1'));
  });
});
