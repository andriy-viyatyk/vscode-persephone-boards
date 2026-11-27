// `execute` in a real BoardHost and webview: the boot features, `hello`, the grant gate and kill-on-close.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { boardFeatures, buildBootMeta } from '../../bridge/bootContext';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { ProcessRegistry } from '../../execute/processRegistry';
import { rootFromUri, type FsRootsProvider } from '../../fs/workspaceRoots';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { BoardHost } from '../../host/boardHost';
import { isAlive, waitUntil } from '../helpers/processProbe';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';
import { createTestPermissions } from '../helpers/testPermissions';
import { createFakeSettings } from '../helpers/fakeSettings';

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

suite('execute feature in a real BoardHost', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let store: BoardStateStore;
  let globalDir: string;
  const perms = createTestPermissions();
  const calls = new Map<string, (method: string, params?: unknown) => Promise<{ result?: unknown; error?: { code: string; message: string } }>>();
  const roots: FsRootsProvider = { boardRoot: (entry) => rootFromUri('board', entry.folder), workspaceRoots: () => [] };

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-exechost-'));
    registry = new BoardRegistry(fixtureEnvironment([path.join(FIXTURES, 'state'), path.join(FIXTURES, 'exec')], globalDir), log);
    await registry.refresh();
    store = new BoardStateStore(new FakeMemento());
    const services: BridgeServices = { state: store, settings: createFakeSettings(), themeKind: () => 'dark', permissions: perms.service };
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    host = new BoardHost(
      registry,
      extension.extensionUri,
      log,
      {
        beforeLoad: (entry, hostContext) => perms.service.ensure(entry, hostContext.mode ?? 'ask'),
        headFragments: (entry, hostContext) => [
          buildBootMeta({ themeKind: 'dark', features: boardFeatures(hostContext.kind, perms.service.effective(entry), entry) }),
        ],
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
          const bridge = attachBoardBridge(proxy, entry, hostContext, services, log, { fsRoots: roots, processes: new ProcessRegistry() });
          return { dispose: () => { bridge.dispose(); injected.dispose(); calls.delete(entry.key); } };
        },
      },
      false,
    );
  });

  suiteTeardown(async () => {
    host.dispose();
    registry.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(globalDir, { recursive: true, force: true });
  });

  const entryNamed = (name: string) => {
    const entry = registry.list().find((candidate) => candidate.name === name);
    assert.ok(entry, `fixture ${name} not found`);
    return entry;
  };

  const report = (entry: { id: string }) =>
    waitFor(async () => {
      const found = await store.get(entry.id, '__execReport');
      return found.found ? (found.value as Record<string, any>) : undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
    });


  test('a granted board has the execute feature and member, and can run a script', async () => {
    const entry = entryNamed('Fixture Exec');
    perms.answers.prompt = true;
    await host.open(entry);
    const seen = await report(entry);
    assert.deepStrictEqual(seen.features, ['state', 'theme', 'execute']);
    assert.strictEqual(seen.hasExecute, true);
    assert.strictEqual(seen.member, 'object');
    assert.strictEqual(seen.error, null);
    assert.strictEqual(seen.info.hasWorkspace, false);
    assert.strictEqual(seen.info.maxConcurrent, 8);
    assert.strictEqual(seen.result.exitCode, 0);
    assert.ok((JSON.parse(seen.result.out) as { argv: string[] }).argv.includes('from-page'));
    const hello = await calls.get(entry.key)!('hello', {});
    assert.deepStrictEqual((hello.result as { features: string[] }).features, ['state', 'theme', 'execute']);
    host.get(entry.key)?.dispose();
  });

  test('a denied board and a board without permissions have no execute; a forced call is permission-denied', async () => {
    const entry = entryNamed('Fixture Exec');
    await perms.service.reset(entry);
    await store.delete(entry.id, '__execReport');
    perms.answers.prompt = false;
    await host.open(entry);
    const denied = await report(entry);
    assert.deepStrictEqual(denied.features, ['state', 'theme']);
    assert.strictEqual(denied.hasExecute, false);
    assert.strictEqual(denied.member, 'undefined');
    const refused = await calls.get(entry.key)!('execute.run', { id: 'x1', kind: 'node', script: 'scripts/print.js', root: 'board' });
    assert.strictEqual(refused.error?.code, 'permission-denied');
    assert.match(refused.error?.message ?? '', /denied for this session/);
    host.get(entry.key)?.dispose();

    const plain = entryNamed('Fixture State');
    await host.open(plain);
    const response = await calls.get(plain.key)!('execute.run', { id: 'x2', kind: 'node', script: 'scripts/print.js', root: 'board' });
    assert.strictEqual(response.error?.code, 'permission-denied');
    assert.match(response.error?.message ?? '', /does not request/);
    host.get(plain.key)?.dispose();
  });

  test('closing the panel kills a running process', async () => {
    const entry = entryNamed('Fixture Exec');
    perms.answers.prompt = true;
    await perms.service.reset(entry);
    await host.open(entry);
    await report(entry);
    const started = await calls.get(entry.key)!('execute.run', { id: 'sleeper', kind: 'node', script: 'scripts/sleep.js', args: ['30000'], root: 'board' });
    const pid = (started.result as { pid: number }).pid;
    assert.ok(isAlive(pid));
    host.get(entry.key)?.dispose();
    const gone = await waitUntil(() => !isAlive(pid), 10000);
    if (!gone) {
      process.kill(pid);
    }
    assert.ok(gone, 'process survived closing the panel');
  });
});
