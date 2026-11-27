// `network` in a real BoardHost and webview: boot features, the grant gate, the page CSP, host fetch against a local server
// (no real internet), and the CSP rebuilt after a revoke.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { boardFeatures, buildBootMeta } from '../../bridge/bootContext';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { BoardHost } from '../../host/boardHost';
import { loadBoardHtml } from '../../host/boardLoader';
import type { BoardPanelHooks } from '../../host/boardPanelHooks';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { startServer, type LocalServer } from '../helpers/localServer';
import { createTestPermissions } from '../helpers/testPermissions';

const FIXTURES = path.resolve(__dirname, '../../../test-fixtures/boards');
const log = { info: () => undefined, warn: () => undefined };

async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs = 15000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error('timed out waiting for the board');
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

type Call = (method: string, params?: unknown) => Promise<{ result?: unknown; error?: { code: string; message: string } }>;

suite('network feature in a real BoardHost', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let store: BoardStateStore;
  let globalDir: string;
  let server: LocalServer;
  let seenHeaders: Record<string, string | string[] | undefined>[];
  let extensionUri: vscode.Uri;
  const perms = createTestPermissions();
  const calls = new Map<string, Call>();
  let hooks: BoardPanelHooks;

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-nethost-'));
    registry = new BoardRegistry(fixtureEnvironment([path.join(FIXTURES, 'net-internet'), path.join(FIXTURES, 'net-full'), path.join(FIXTURES, 'state')], globalDir), log);
    await registry.refresh();
    store = new BoardStateStore(new FakeMemento());
    seenHeaders = [];
    server = await startServer((request, response) => {
      seenHeaders.push(request.headers);
      response.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
      response.end(`served ${request.url}`);
    });
    const services: BridgeServices = { state: store, settings: createFakeSettings(), themeKind: () => 'dark', permissions: perms.service };
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    extensionUri = extension.extensionUri;
    hooks = {
      beforeLoad: (entry, hostContext) => perms.service.ensure(entry, hostContext.mode ?? 'ask'),
      headFragments: (entry, hostContext) => [
        buildBootMeta({ themeKind: 'dark', features: boardFeatures(hostContext.kind, perms.service.effective(entry), entry) }),
      ],
      networkAccess: (entry) => perms.service.effective(entry).effective.network,
      attach: (panel, entry, hostContext) => {
        const injected = new vscode.EventEmitter<unknown>();
        const responses: { id?: number; result?: unknown; error?: { code: string; message: string } }[] = [];
        let nextId = 1000;
        const proxy = {
          webview: {
            onDidReceiveMessage: (listener: (message: unknown) => unknown) =>
              vscode.Disposable.from(panel.webview.onDidReceiveMessage(listener), injected.event(listener)),
            postMessage: (message: unknown) => {
              responses.push(message as (typeof responses)[number]);
              return panel.webview.postMessage(message);
            },
          },
        } as unknown as Pick<vscode.WebviewPanel, 'webview'>;
        calls.set(entry.key, async (method, params) => {
          const id = nextId++;
          injected.fire({ channel: 'board', v: 1, id, method, params });
          return waitFor(async () => responses.find((response) => response.id === id));
        });
        const bridge = attachBoardBridge(proxy, entry, hostContext, services, log, { extensionVersion: '9.9.9' });
        return {
          dispose: () => {
            bridge.dispose();
            injected.dispose();
            calls.delete(entry.key);
          },
        };
      },
    };
    host = new BoardHost(registry, extensionUri, log, hooks, false);
  });

  suiteTeardown(async () => {
    host.dispose();
    registry.dispose();
    await server.close();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(globalDir, { recursive: true, force: true });
  });

  const entryNamed = (name: string): BoardEntry => {
    const entry = registry.list().find((candidate) => candidate.name === name);
    assert.ok(entry, `fixture ${name} not found`);
    return entry;
  };

  const report = (entry: BoardEntry) =>
    waitFor(async () => {
      const found = await store.get(entry.id, '__netReport');
      return found.found ? (found.value as Record<string, any>) : undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
    });

  const prepare = async (entry: BoardEntry) => {
    await store.delete(entry.id, '__netReport');
    await store.set(entry.id, '__netUrl', `${server.origin}/`);
  };

  const csp = async (entry: BoardEntry): Promise<string> => {
    const webview = { cspSource: 'S', asWebviewUri: (uri: vscode.Uri) => uri } as unknown as vscode.Webview;
    const { html } = await loadBoardHtml(webview, entry, { extensionUri, hooks, log }, { kind: 'tab', mode: 'silent' });
    const match = /Content-Security-Policy" content="([^"]*)"/.exec(html);
    assert.ok(match);
    return match[1].replace(/&#39;/g, "'");
  };

  test('full: the feature, a page fetch (connect-src widened) and a host fetch with headers and user-agent', async () => {
    const entry = entryNamed('Fixture Net Full');
    await prepare(entry);
    perms.answers.prompt = true;
    await host.open(entry);
    const seen = await report(entry);
    assert.deepStrictEqual(seen.features, ['state', 'theme', 'network']);
    assert.strictEqual(seen.hasNetwork, true);
    assert.strictEqual(seen.member, 'object');
    assert.strictEqual(seen.error, null);
    assert.strictEqual(seen.info.mode, 'full');
    assert.deepStrictEqual(seen.hostFetch, { ok: true, status: 200, body: 'served /host' });
    assert.strictEqual(seen.pageFetch, 'served /page');
    const hostRequest = seenHeaders.find((headers) => headers['x-test'] === '1');
    assert.ok(hostRequest);
    assert.strictEqual(hostRequest['user-agent'], 'PersephoneBoards/9.9.9');
    assert.strictEqual(hostRequest['accept-encoding'], 'identity');
    const hello = await calls.get(entry.key)!('hello', {});
    assert.deepStrictEqual((hello.result as { features: string[] }).features, ['state', 'theme', 'network']);
    const directives = await csp(entry);
    assert.ok(directives.includes('connect-src S https: http: wss: ws:'), directives);
    host.get(entry.key)?.dispose();
  });

  test('internet: host fetch to a loopback address is permission-denied with no connection; the page fetch is a CSP violation', async () => {
    const entry = entryNamed('Fixture Net Internet');
    await prepare(entry);
    const before = server.connections();
    perms.answers.prompt = true;
    await host.open(entry);
    const seen = await report(entry);
    assert.deepStrictEqual(seen.features, ['state', 'theme', 'network']);
    assert.strictEqual(seen.info.mode, 'internet');
    assert.strictEqual(seen.error, 'permission-denied');
    assert.strictEqual(seen.hostFetch, null);
    assert.strictEqual(seen.pageFetch, 'blocked:TypeError');
    assert.strictEqual(server.connections(), before, 'the local server saw no connection');
    const directives = await csp(entry);
    assert.ok(/connect-src S(;|$)/.test(directives), directives);
    assert.ok(directives.includes('img-src S data: blob: https:'), directives);
    host.get(entry.key)?.dispose();
  });

  test('a board without the grant: no network feature, forced calls are permission-denied, CSP unchanged', async () => {
    const entry = entryNamed('Fixture Net Internet');
    await perms.service.reset(entry);
    await prepare(entry);
    perms.answers.prompt = false;
    await host.open(entry);
    const denied = await report(entry);
    assert.deepStrictEqual(denied.features, ['state', 'theme']);
    assert.strictEqual(denied.hasNetwork, false);
    assert.strictEqual(denied.member, 'undefined');
    const refused = await calls.get(entry.key)!('network.fetch', { id: 'x1', url: 'https://example.com/' });
    assert.strictEqual(refused.error?.code, 'permission-denied');
    assert.match(refused.error?.message ?? '', /denied for this session/);
    const directives = await csp(entry);
    assert.ok(!directives.includes('https:'), directives);
    assert.ok(!directives.includes('http:'), directives);
    host.get(entry.key)?.dispose();

    const plain = entryNamed('Fixture State');
    await host.open(plain);
    const response = await calls.get(plain.key)!('network.fetch', { id: 'x2', url: 'https://example.com/' });
    assert.strictEqual(response.error?.code, 'permission-denied');
    assert.match(response.error?.message ?? '', /does not request/);
    host.get(plain.key)?.dispose();
  });

  test('after permissions.reset the next page build has no network CSP additions', async () => {
    const entry = entryNamed('Fixture Net Full');
    perms.answers.prompt = true;
    await perms.service.ensure(entry, 'ask-again');
    assert.ok((await csp(entry)).includes('https:'));
    await perms.service.reset(entry);
    const directives = await csp(entry);
    assert.ok(!directives.includes('https:') && !directives.includes('wss:'), directives);
  });
});
