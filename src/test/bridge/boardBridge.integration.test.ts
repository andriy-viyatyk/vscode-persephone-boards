import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardBridge } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { BRIDGE_METHODS, type BridgeMethod, type BridgeServices } from '../../bridge/bridgeMethods';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { BoardHost } from '../../host/boardHost';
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

suite('BoardBridge integration', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let store: BoardStateStore;
  let globalDir: string;
  let attached = 0;
  let disposed = 0;

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-bridge-'));
    registry = new BoardRegistry(fixtureEnvironment([path.join(FIXTURES, 'state'), path.join(FIXTURES, 'api')], globalDir), log);
    await registry.refresh();
    store = new BoardStateStore(new FakeMemento());
    const services: BridgeServices = { state: store, settings: createFakeSettings(), themeKind: () => 'dark', permissions: createTestPermissions().service };
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    host = new BoardHost(
      registry,
      extension.extensionUri,
      log,
      {
                attach: (panel, entry) => {
          attached++;
          const bridge = new BoardBridge(panel.webview, entry, BRIDGE_METHODS, services, log);
          return { dispose: () => { disposed++; bridge.dispose(); } };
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

  test('state set/get from a board persists across close and reopen; bridge is disposed with the panel', async () => {
    const entry = entryNamed('Fixture State');
    const panel = await host.open(entry);
    assert.ok(panel);
    assert.strictEqual(await waitFor(async () => {
      const found = await store.get(entry.id, '__result');
      return found.found ? found.value : undefined;
    }), 1);
    assert.deepStrictEqual(await store.get(entry.id, 'k'), { found: true, value: 1 });

    const disposedBefore = disposed;
    panel.dispose();
    assert.strictEqual(disposed, disposedBefore + 1);
    assert.strictEqual(attached, disposed);

    await host.open(entry);
    assert.strictEqual(await waitFor(async () => {
      const found = await store.get(entry.id, '__second');
      return found.found ? found.value : undefined;
    }), 1);
    host.get(entry.key)?.dispose();
  });

  test('window.persephone shape, no legacy global, acquireVsCodeApi guard, local fetch and CSP in a real webview', async () => {
    const entry = entryNamed('Fixture Api');
    await host.open(entry);
    const report = (await waitFor(async () => {
      const found = await store.get(entry.id, '__report');
      return found.found ? found.value : undefined;
    })) as Record<string, unknown>;
    assert.strictEqual(report.persephone, 'object');
    assert.strictEqual(report.legacyGlobal, 'undefined', 'the removed legacy global is gone');
    assert.strictEqual(report.hasStorage, 'object');
    assert.strictEqual(report.hasFileApi, 'function');
    assert.strictEqual(report.acquire, 'acquireVsCodeApi is reserved by the host; use window.persephone');
    assert.deepStrictEqual(report.fetched, { hello: 'data' });
    assert.strictEqual(report.violations, 0);
    host.get(entry.key)?.dispose();
  });
});

suite('BoardBridge privileged methods (real BoardHost, test-only method)', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let store: BoardStateStore;
  let globalDir: string;
  const perms = createTestPermissions();
  const calls = new Map<string, (method: string) => Promise<{ result?: unknown; error?: { code: string; message: string } }>>();
  const privileged: BridgeMethod = { name: 'test.privileged', requires: 'execute', handler: () => 'ran' };

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-perm-'));
    registry = new BoardRegistry(fixtureEnvironment([path.join(FIXTURES, 'state'), path.join(FIXTURES, 'perm')], globalDir), log);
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
        attach: (panel, entry, hostContext) => {
          // The page cannot call an arbitrary method, so a second message source is teed into the real bridge.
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
          calls.set(entry.key, async (method) => {
            const id = nextId++;
            injected.fire({ channel: 'board', v: 1, id, method });
            return waitFor(async () => responses.find((response) => response.id === id));
          });
          const bridge = attachBoardBridge(proxy, entry, hostContext, services, log, { extraMethods: [privileged] });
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

  test('ungranted, granted, reset: the check follows the grant', async () => {
    const entry = entryNamed('Fixture Perm');
    // Deny on first open.
    perms.answers.prompt = false;
    await host.open(entry);
    assert.strictEqual(perms.prompts.length, 1);
    const refused = await calls.get(entry.key)!('test.privileged');
    assert.strictEqual(refused.error?.code, 'permission-denied');
    assert.match(refused.error?.message ?? '', /denied for this session/);
    host.get(entry.key)?.dispose();

    // A user open asks again; Allow grants.
    perms.answers.prompt = true;
    await host.open(entry);
    assert.strictEqual(perms.prompts.length, 2);
    assert.strictEqual((await calls.get(entry.key)!('test.privileged')).result, 'ran');

    // Reset: refused again, with the open panel unchanged.
    await perms.service.reset(entry);
    const afterReset = await calls.get(entry.key)!('test.privileged');
    assert.strictEqual(afterReset.error?.code, 'permission-denied');
    assert.match(afterReset.error?.message ?? '', /not granted/);
    host.get(entry.key)?.dispose();
  });

  test('a board without the permission is refused and never prompts', async () => {
    const entry = entryNamed('Fixture State');
    const promptsBefore = perms.prompts.length;
    await host.open(entry);
    assert.strictEqual(perms.prompts.length, promptsBefore);
    const response = await calls.get(entry.key)!('test.privileged');
    assert.strictEqual(response.error?.code, 'permission-denied');
    assert.match(response.error?.message ?? '', /does not request/);
    host.get(entry.key)?.dispose();
  });
});
