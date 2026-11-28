// `getFilePath`, `host.*` and `page.visible` in real webviews (US-040): fixture boards report through
// `persephone.storage.set(...)` into a store the test reads (the pattern of persephoneCore.integration.test.ts).
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { BoardEditorChoices } from '../../host/boardEditorChoices';
import { BoardEditorProvider } from '../../host/boardEditorProvider';
import { BoardHost } from '../../host/boardHost';
import type { BoardPanelHooks } from '../../host/boardPanelHooks';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { createTestPermissions } from '../helpers/testPermissions';

const BOARDS = path.resolve(__dirname, '../../../test-fixtures/boards');
const log = { info: () => undefined, warn: () => undefined };
const cancellation = new vscode.CancellationTokenSource().token;

async function until<T>(read: () => Promise<T | undefined> | T | undefined, what: string, timeoutMs = 20000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

suite('window.persephone editor boards in a real webview', () => {
  let registry: BoardRegistry;
  let store: BoardStateStore;
  let provider: BoardEditorProvider;
  let host: BoardHost;
  let dir: string;
  let globalDir: string;
  let counter = 0;
  const panels: vscode.WebviewPanel[] = [];

  const find = (name: string): BoardEntry => {
    const entry = registry.list().find((candidate) => candidate.name === name);
    assert.ok(entry, name);
    return entry;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const read = async (entry: BoardEntry, key: string): Promise<any> => {
    const found = await store.get(entry.id, key);
    return found.found ? found.value : undefined;
  };

  suiteSetup(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-pe-'));
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-pe-global-'));
    registry = new BoardRegistry(
      fixtureEnvironment([path.join(BOARDS, 'persephone-editor-content'), path.join(BOARDS, 'persephone-editor-simple')], globalDir),
      log,
    );
    await registry.refresh();
    store = new BoardStateStore(new FakeMemento());
    const permissions = createTestPermissions().service;
    const services: BridgeServices = { state: store, settings: createFakeSettings(), themeKind: () => 'dark', permissions };
    const hooks: BoardPanelHooks = {
      themeKind: () => 'dark',
      attach: (panel, entry, hostContext) => attachBoardBridge(panel, entry, hostContext, services, log),
    };
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    provider = new BoardEditorProvider({
      registry,
      extensionUri: extension.extensionUri,
      log,
      hooks,
      choices: new BoardEditorChoices(new FakeMemento()),
    });
    host = new BoardHost(registry, extension.extensionUri, log, hooks, false);
  });

  suiteTeardown(async () => {
    host.dispose();
    registry.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    // best effort: on Windows the editor's file watcher may still hold the folder
    for (const folder of [dir, globalDir]) {
      try {
        fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {
        // temp folder, left for the OS
      }
    }
  });

  teardown(() => {
    panels.splice(0).forEach((panel) => panel.dispose());
  });

  async function openEditor(file: string): Promise<{ panel: vscode.WebviewPanel; document: vscode.TextDocument }> {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    // Retained, like the real editor panel: a hidden page must keep running to see its visibility change.
    const panel = vscode.window.createWebviewPanel('persephoneBoards.testEditor', 'test', vscode.ViewColumn.One, {
      enableScripts: true,
      retainContextWhenHidden: true,
    });
    panels.push(panel);
    await provider.resolveCustomTextEditor(document, panel, cancellation);
    return { panel, document };
  }

const reset = async (entry: BoardEntry): Promise<void> => {    for (const key of ['initial', 'vis', 'changes', 'cmd', 'ack']) {      await store.delete(entry.id, key);    }  };
  const fileWith = (extension: string, text: string): string => {
    const file = path.join(dir, `file${counter++}.${extension}`);
    fs.writeFileSync(file, text);
    return file;
  };

  test('content host: path, raw content, language, setContent, edits, save', async () => {
    const entry = find('Fixture Persephone Editor Content');
    const file = fileWith('pcontent', 'line1\r\nline2\r\n');
    const { document } = await openEditor(file);
    const initial = await until(() => read(entry, 'initial'), 'initial report');
    assert.strictEqual(initial.failure, undefined, String(initial.failure));
    assert.strictEqual(initial.filePath, document.uri.fsPath);
    assert.strictEqual(initial.content, 'line1\r\nline2\r\n', 'raw text, CRLF kept');
    assert.strictEqual(initial.language, document.languageId);
    assert.deepStrictEqual(initial.pageKeys, ['onVisibilityChange', 'visible']);
    assert.strictEqual(initial.streamUrl, 'undefined');
    assert.strictEqual(initial.setModified, 'undefined');
    // the first content was delivered once to the listener registered at load
    assert.deepStrictEqual((await read(entry, 'changes')) ?? [], [['line1\r\nline2\r\n', document.languageId]]);

    // the board's own write marks the document dirty and never comes back as a change
    await store.set(entry.id, 'cmd', { n: 1, op: 'set', text: 'line1\nboard\n' });
    const ack = await until(async () => {
      const value = await read(entry, 'ack');
      return value?.n === 1 ? value : undefined;
    }, 'set ack');
    assert.strictEqual(ack.content, 'line1\nboard\n', 'getContent returns the written value at once');
    await until(() => (document.getText() === 'line1\r\nboard\r\n' ? true : undefined), 'document edited (CRLF kept)');
    await until(() => (document.isDirty ? true : undefined), 'document dirty');
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.strictEqual(((await read(entry, 'changes')) ?? []).length, 1, 'no echo of the board own edit');

    // a text-editor edit reaches the board once, with the language
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(0, 0), 'X');
    await vscode.workspace.applyEdit(edit);
    const changes = await until(async () => {
      const value = (await read(entry, 'changes')) ?? [];
      return value.length === 2 ? value : undefined;
    }, 'external change');
    assert.deepStrictEqual(changes[1], ['Xline1\r\nboard\r\n', document.languageId]);

    // save clears dirty
    await store.set(entry.id, 'cmd', { n: 2, op: 'save' });
    await until(() => (document.isDirty ? undefined : true), 'saved');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'Xline1\r\nboard\r\n');
  });

  test('simple board: path, host.getContent rejects with Persephone text, setContent and save are inert', async () => {
    const entry = find('Fixture Persephone Editor Simple');
    await reset(entry);
    const file = fileWith('psimple', 'plain\n');
    const { document } = await openEditor(file);
    const initial = await until(() => read(entry, 'initial'), 'initial report');
    assert.strictEqual(initial.failure, undefined, String(initial.failure));
    assert.strictEqual(initial.filePath, document.uri.fsPath);
    assert.strictEqual(initial.getContent, 'persephone.host is available only for content-host boards');
    assert.strictEqual(initial.code, 'undefined');
    assert.strictEqual(initial.getLanguage, 'persephone.host is available only for content-host boards');
    assert.strictEqual(initial.inert, 'ok');
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.strictEqual(document.getText(), 'plain\n');
    assert.strictEqual(document.isDirty, false);
  });

  test('page.visible follows the panel: true, false when another tab covers it, true again', async () => {
    const entry = find('Fixture Persephone Editor Simple');
    await reset(entry);
    const file = fileWith('psimple', 'v\n');
    const first = await openEditor(file);
    await until(() => read(entry, 'initial'), 'initial report');
    // the listener registered at load replays `false` first (the handshake has not answered yet), then the real value
    await until(async () => (((await read(entry, 'vis')) ?? [])[1] === true ? true : undefined), 'visible true');
    const cover = vscode.window.createWebviewPanel('persephoneBoards.testCover', 'cover', vscode.ViewColumn.One, { enableScripts: false });
    panels.push(cover);
    await until(async () => ((await read(entry, 'vis')) ?? []).length >= 3 ? true : undefined, 'visible false');
    first.panel.reveal(vscode.ViewColumn.One, false);
    const seen = await until(async () => {
      const value = (await read(entry, 'vis')) ?? [];
      return value.length >= 4 ? value : undefined;
    }, 'visible true again');
    assert.deepStrictEqual(seen.slice(0, 4), [false, true, false, true]);
  });

  test('a tab host: getFilePath is undefined and host.* rejects', async () => {
    const entry = find('Fixture Persephone Editor Simple');
    await reset(entry);
    await host.open(entry);
    const initial = await until(() => read(entry, 'initial'), 'initial report');
    assert.strictEqual(initial.failure, undefined, String(initial.failure));
    assert.strictEqual(initial.filePath, null);
    assert.strictEqual(initial.getContent, 'persephone.host is available only for content-host boards');
    host.get(entry.key)?.dispose();
  });
});
