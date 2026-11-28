// The file and opening members of `window.persephone` in a real BoardHost and webview. The fixture board reports through
// `persephone.storage.set('__report', ...)` (the pattern of persephoneCore.integration.test.ts); the board folder is a
// temp copy of the fixture with data files beside it.
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { BoardHost } from '../../host/boardHost';
import { createPersephoneBootFragment } from '../../host/persephoneBootFragment';
import { BoardVarsStore } from '../../vars/boardVarsStore';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { createTestPermissions } from '../helpers/testPermissions';

const FIXTURE = path.resolve(__dirname, '../../../test-fixtures/boards/persephone-files');
const log = { info: () => undefined, warn: () => undefined };

async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs = 25000): Promise<T> {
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

suite('window.persephone files in a real webview', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let store: BoardStateStore;
  let tempRoot: string;
  let boardDir: string;

  suiteSetup(async () => {
    tempRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-pfiles-')));
    boardDir = path.join(tempRoot, 'board');
    fs.mkdirSync(path.join(boardDir, 'many'), { recursive: true });
    fs.mkdirSync(path.join(boardDir, 'watched'));
    for (const name of ['board-manifest.json', 'index.html']) {
      fs.copyFileSync(path.join(FIXTURE, name), path.join(boardDir, name));
    }
    fs.writeFileSync(path.join(boardDir, 'a.txt'), 'line one\nline two\nline three\n');
    fs.writeFileSync(path.join(boardDir, 'bin.dat'), Buffer.from([0, 1, 2, 255, 254]));
    fs.writeFileSync(path.join(tempRoot, 'outside.txt'), 'outside');
    for (let index = 1; index <= 5; index += 1) {
      fs.writeFileSync(path.join(boardDir, 'many', `p${index}.txt`), String(index));
    }
    registry = new BoardRegistry(fixtureEnvironment([boardDir], path.join(tempRoot, 'global')), log);
    await registry.refresh();
    store = new BoardStateStore(new FakeMemento());
    const test = createTestPermissions();
    test.answers.prompt = true;
    const permissions = test.service;
    const services: BridgeServices = {
      state: store,
      settings: createFakeSettings(),
      themeKind: () => 'dark',
      permissions,
      persephone: {
        vars: new BoardVarsStore({ get: async () => undefined, store: async () => undefined, delete: async () => undefined }),
        clipboard: { writeText: async () => undefined },
        window: { info: () => undefined, warning: () => undefined, error: () => undefined },
      },
    };
    const bootFragment = createPersephoneBootFragment({ language: () => 'en', themeKind: () => 'dark', log: { warn: () => undefined } });
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    host = new BoardHost(
      registry,
      extension.extensionUri,
      log,
      {
        themeKind: () => 'dark',
        beforeLoad: (entry, hostContext) => permissions.ensure(entry, hostContext.mode ?? 'ask'),
        headFragments: async (entry) => [await bootFragment(entry)],
        attach: (panel, entry, hostContext) => attachBoardBridge(panel, entry, hostContext, services, log),
      },
      false,
    );
  });

  suiteTeardown(async () => {
    host.dispose();
    registry.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // a VS Code file watcher may still hold the folder on Windows; the OS temp folder is cleaned later
    }
  });

  test('read, write, list, access, errors, watch, openContent and openRawLink through the real bridge', async function () {
    this.timeout(60000);
    const entry = registry.list().find((candidate) => candidate.name === 'Fixture Persephone Files');
    assert.ok(entry);
    await host.open(entry);
    await waitFor(async () => {
      const found = await store.get(entry.id, '__watching');
      return found.found ? true : undefined;
    }).catch(async (error: Error) => {
      const step = await store.get(entry.id, '__step');
      const report = await store.get(entry.id, '__report');
      throw new Error(`${error.message}; step ${JSON.stringify(step)}; report ${JSON.stringify(report)}`);
    });
    fs.writeFileSync(path.join(boardDir, 'watched', 'new.txt'), 'n');
    const report = (await waitFor(async () => {
      const found = await store.get(entry.id, '__report');
      return found.found ? found.value : undefined;
    }).catch(async (error: Error) => {
      throw new Error(`${error.message}; step ${JSON.stringify(await store.get(entry.id, '__step'))}`);
    })) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

    assert.strictEqual(report.failure, undefined, String(report.failure));
    assert.strictEqual(report.utf8, 'line one\nline two\nline three\n');
    assert.strictEqual(report.base64, Buffer.from('line one\nline two\nline three\n').toString('base64'));
    assert.deepStrictEqual(report.binary, { isU8: true, values: [0, 1, 2, 255, 254] });
    assert.deepStrictEqual([...fs.readFileSync(path.join(boardDir, 'out', 'bytes.bin'))], [9, 0, 255, 128]);
    assert.strictEqual(fs.readFileSync(path.join(boardDir, 'out', 'text.txt'), 'utf8'), 'héllo');
    assert.deepStrictEqual(report.paging, [2, 2, 1, 'string', 'undefined']);
    assert.deepStrictEqual(report.access, [{ read: true, write: true }, { read: false, write: false }]);
    assert.strictEqual(report.missing.code, 'ENOENT');
    assert.strictEqual(report.folder.code, 'EISDIR');
    assert.deepStrictEqual(
      [report.outside.code, report.outside.message],
      ['permission-denied', 'permission-denied: "fileSystem" is not enabled in board-manifest.json'],
    );
    assert.strictEqual(report.badEncoding.code, undefined);
    assert.match(report.badEncoding.message, /^Unknown file encoding "latin1"/);
    assert.ok(report.watch.includes('created'), JSON.stringify(report.watch));
    assert.strictEqual(typeof report.contentId, 'string');
    assert.ok(
      vscode.workspace.textDocuments.some((document) => document.uri.scheme === 'untitled' && document.getText() === '# hi'),
      'openContent created an untitled document with the content',
    );
    const active = await waitFor(async () => {
      return vscode.window.visibleTextEditors.find((editor) => editor.document.uri.fsPath.toLowerCase() === path.join(boardDir, 'a.txt').toLowerCase());
    });
    assert.strictEqual(active.selection.active.line, 1, 'revealLine 2 selects the second line');
  });
});
