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
import { evalInPage, snapshotPage } from '../../debug/pageCommands';
import { screenshotPage } from '../../debug/pageShot';
import { PageRegistry } from '../../debug/pageRegistry';
import { BoardHost } from '../../host/boardHost';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { createTestPermissions } from '../helpers/testPermissions';

const FIXTURES = path.resolve(__dirname, '../../../test-fixtures/boards');
const log = { info: () => undefined, warn: () => undefined };
const RESOURCE_COUNT = "performance.getEntriesByType('resource').filter((entry) => entry.name.includes('shot-rasterizer.js')).length";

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

suite('In-page screenshot integration (real webview)', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let pages: PageRegistry;
  let globalDir: string;
  let page: LivePage;

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-pageshot-'));
    registry = new BoardRegistry(fixtureEnvironment([path.join(FIXTURES, 'page-commands'), path.join(FIXTURES, 'basic')], globalDir), log);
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
    const entry = registry.list().find((candidate) => candidate.name === 'Fixture Page Commands');
    assert.ok(entry, 'fixture not found');
    await host.open(entry);
    page = await waitFor(() => pages.forBoard(entry.key)[0], 'the page');
    await waitFor(() => (page.loaded ? true : undefined), 'the page to load');
    await waitFor(async () => ((await snapshotPage(page)).text.includes('Arrived late') ? true : undefined), 'the late element');
  });

  suiteTeardown(async () => {
    host.dispose();
    pages.dispose();
    registry.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(globalDir, { recursive: true, force: true });
  });

  test('the rasterizer is loaded lazily, once, on the first screenshot', async () => {
    assert.strictEqual((await evalInPage(page, RESOURCE_COUNT)).text, '0', 'a never-screenshotted page must not load the rasterizer');
    const first = await screenshotPage(page, { maxEdge: 600 });
    assert.strictEqual((await evalInPage(page, RESOURCE_COUNT)).text, '1');
    await screenshotPage(page, { maxEdge: 600 });
    assert.strictEqual((await evalInPage(page, RESOURCE_COUNT)).text, '1', 'kept for the lifetime of the page');
    assert.strictEqual(first.mimeType, 'image/png');
  });

  test('a viewport picture: PNG header, size within maxEdge, metadata', async () => {
    const answer = await screenshotPage(page, { maxEdge: 600 });
    assert.deepStrictEqual(Array.from(answer.bytes.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);
    assert.strictEqual(answer.captured, 'viewport');
    assert.ok(Math.max(answer.width, answer.height) <= 600, `${answer.width}x${answer.height}`);
    assert.ok(answer.width > 0 && answer.height > 0);
    assert.ok(answer.scale > 0 && answer.scale <= 1);
    assert.ok(answer.cssSize.width > 0);
  });

  test('jpeg, a selector target and fullPage', async () => {
    const jpeg = await screenshotPage(page, { format: 'jpeg', quality: 70, maxEdge: 500 });
    assert.deepStrictEqual(Array.from(jpeg.bytes.subarray(0, 2)), [0xff, 0xd8]);
    assert.strictEqual(jpeg.format, 'jpeg');
    const element = await screenshotPage(page, { target: 'h1', maxEdge: 500 });
    assert.strictEqual(element.captured, 'element');
    assert.ok(element.region.height > 0 && element.region.height < jpeg.cssSize.height);
    const full = await screenshotPage(page, { fullPage: true, maxEdge: 800 });
    assert.strictEqual(full.captured, 'fullPage');
    assert.ok(Math.max(full.width, full.height) <= 800);
  });
});
