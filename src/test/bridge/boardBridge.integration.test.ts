import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardBridge } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { buildBootMeta } from '../../bridge/bootContext';
import { BRIDGE_METHODS, type BridgeServices } from '../../bridge/bridgeMethods';
import { BoardHost } from '../../host/boardHost';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';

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
    const services: BridgeServices = { state: store, themeKind: () => 'dark' };
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    host = new BoardHost(
      registry,
      extension.extensionUri,
      log,
      {
        headFragments: () => [buildBootMeta({ themeKind: services.themeKind() })],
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

  test('boardApi shape, acquireVsCodeApi guard, local fetch and CSP in a real webview', async () => {
    const entry = entryNamed('Fixture Api');
    await host.open(entry);
    const report = (await waitFor(async () => {
      const found = await store.get(entry.id, '__report');
      return found.found ? found.value : undefined;
    })) as Record<string, unknown>;
    assert.deepStrictEqual(report.early, { version: '0.1.0', host: 'vscode', features: ['state', 'theme'], themeKind: report.early && (report.early as { themeKind: string }).themeKind });
    assert.ok(['light', 'dark', 'high-contrast', 'high-contrast-light'].includes((report.early as { themeKind: string }).themeKind));
    assert.strictEqual(report.hasFs, false);
    assert.strictEqual(report.fsUndefined, true);
    assert.strictEqual(report.frozen, true);
    assert.strictEqual(report.acquire, 'boards use window.boardApi; acquireVsCodeApi is reserved by the host');
    assert.deepStrictEqual(report.fetched, { hello: 'data' });
    assert.strictEqual(report.violations, 0);
    host.get(entry.key)?.dispose();
  });
});
