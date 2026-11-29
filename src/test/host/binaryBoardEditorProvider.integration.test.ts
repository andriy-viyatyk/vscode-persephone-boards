import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardLogger } from '../../board/boardEntry';
import { BoardRegistry } from '../../board/boardRegistry';
import { PageRegistry } from '../../debug/pageRegistry';
import { BinaryBoardEditorProvider } from '../../host/binaryBoardEditorProvider';
import { BoardEditorChoices } from '../../host/boardEditorChoices';
import type { BoardHostContext, BoardPanelHooks } from '../../host/boardPanelHooks';
import { LivePanelRegistry } from '../../host/livePanelRegistry';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';

const ROOT = path.resolve(__dirname, '../../..');
const SAMPLE_BOARD = path.join(ROOT, 'samples', 'workspace', '.boards', 'bytes-board');
const CONTENT_BOARD = path.join(ROOT, 'test-fixtures', 'boards', 'persephone-editor-content');
const SAMPLE_BYTES = path.join(ROOT, 'samples', 'workspace', 'sample.bytes');
const noLog: BoardLogger = { info: () => undefined, warn: () => undefined };
const cancellation = new vscode.CancellationTokenSource().token;

suite('BinaryBoardEditorProvider integration', () => {
  let registry: BoardRegistry;
  let globalDir: string;
  let extensionUri: vscode.Uri;
  let contentFile: string;
  const hookCalls = { head: [] as BoardHostContext[], attach: [] as BoardHostContext[], disposed: 0 };
  const hooks: BoardPanelHooks = {
    headFragments: (_entry, host) => {
      hookCalls.head.push(host);
      return [];
    },
    attach: (_panel, _entry, host) => {
      hookCalls.attach.push(host);
      return { dispose: () => hookCalls.disposed++ };
    },
  };

  function makeProvider(pages?: PageRegistry, livePanels?: LivePanelRegistry): BinaryBoardEditorProvider {
    return new BinaryBoardEditorProvider({
      registry,
      choices: new BoardEditorChoices(new FakeMemento()),
      pickBoard: () => Promise.resolve(undefined),
      context: { extensionUri, hooks, pages, livePanels, log: noLog },
    });
  }

  async function resolve(provider: BinaryBoardEditorProvider, uri: vscode.Uri): Promise<vscode.WebviewPanel> {
    const document = provider.openCustomDocument(uri);
    const panel = vscode.window.createWebviewPanel('persephoneBoards.testBinaryEditor', 'test', vscode.ViewColumn.Active, { enableScripts: true });
    await provider.resolveCustomEditor(document, panel, cancellation);
    return panel;
  }

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-binary-'));
    contentFile = path.join(globalDir, 'sample.pcontent');
    fs.writeFileSync(contentFile, 'text');
    registry = new BoardRegistry(fixtureEnvironment([SAMPLE_BOARD, CONTENT_BOARD], globalDir), noLog);
    await registry.refresh();
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    extensionUri = extension.extensionUri;
  });

  suiteTeardown(() => {
    registry.dispose();
    fs.rmSync(globalDir, { recursive: true, force: true });
  });

  setup(() => {
    hookCalls.head.length = 0;
    hookCalls.attach.length = 0;
    hookCalls.disposed = 0;
  });

  test('openCustomDocument returns the uri and a no-op dispose, without reading the file', () => {
    const uri = vscode.Uri.file(path.join(globalDir, 'does-not-exist.bytes'));
    const document = makeProvider().openCustomDocument(uri);
    assert.strictEqual(document.uri.toString(), uri.toString());
    document.dispose();
  });

  test('a simple board loads with board meta, CSP and base; hooks see the uri and no document', async () => {
    const uri = vscode.Uri.file(SAMPLE_BYTES);
    const panel = await resolve(makeProvider(), uri);
    const html = panel.webview.html;
    assert.ok(html.includes('name="board-id"'));
    assert.ok(html.includes('Content-Security-Policy'));
    assert.ok(html.includes('<base href='));
    assert.strictEqual(hookCalls.head.length, 1);
    assert.strictEqual(hookCalls.attach.length, 1);
    for (const host of [hookCalls.head[0], hookCalls.attach[0]]) {
      assert.ok(host.kind === 'editor' && host.uri.toString() === uri.toString());
      assert.ok(host.kind === 'editor' && host.document === undefined);
    }
    panel.dispose();
    assert.strictEqual(hookCalls.disposed, 1);
  });

  test('the page registry gets the file; closing the editor removes the page', async () => {
    const pages = new PageRegistry();
    const livePanels = new LivePanelRegistry();
    const uri = vscode.Uri.file(SAMPLE_BYTES);
    const panel = await resolve(makeProvider(pages, livePanels), uri);
    const [page] = pages.list();
    assert.ok(page);
    assert.strictEqual(page.kind, 'editor');
    assert.strictEqual(page.file?.toString(), uri.toString());
    assert.strictEqual(page.entry.name, 'Bytes Board');
    panel.dispose();
    assert.strictEqual(pages.list().length, 0);
    pages.dispose();
  });

  test('no board for the file: the no-board page with the reopen link, no hooks', async () => {
    const panel = await resolve(makeProvider(), vscode.Uri.file(path.join(globalDir, 'x.unmatched')));
    assert.ok(panel.webview.html.includes('command:persephoneBoards.reopenAsText?'));
    assert.strictEqual(hookCalls.attach.length, 0);
    panel.dispose();
  });

  test('a content-host board gets an explanatory page that links to the text editor', async () => {
    const panel = await resolve(makeProvider(), vscode.Uri.file(contentFile));
    const html = panel.webview.html;
    assert.ok(html.includes('needs a text document'));
    assert.ok(html.includes('command:vscode.openWith?'));
    assert.ok(html.includes(encodeURIComponent('persephoneBoards.editor')));
    assert.strictEqual(hookCalls.attach.length, 0);
    panel.dispose();
  });

  suite('fallback for a file opened by default whose board is not available (US-061)', () => {
    const MASKS = { '*.unmatched': 'persephoneBoards.binaryEditor' };
    const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

    function fallbackProvider(extra: { workbench?: Record<string, string>; now?: () => number } = {}) {
      const reopened: string[] = [];
      const messages: string[] = [];
      const provider = new BinaryBoardEditorProvider({
        registry,
        choices: new BoardEditorChoices(new FakeMemento()),
        pickBoard: () => Promise.resolve(undefined),
        workbenchAssociations: () => extra.workbench ?? {},
        reopenAsText: (uri) => {
          reopened.push(uri.toString());
          return Promise.resolve();
        },
        notify: (message) => messages.push(message),
        now: extra.now,
        context: { extensionUri, hooks, log: noLog },
      });
      return { provider, reopened, messages };
    }

    test('none plus opened-by-default reopens once inside the guard window, with a message and no error page', async () => {
      let now = 1000;
      const { provider, reopened, messages } = fallbackProvider({ workbench: MASKS, now: () => now });
      const uri = vscode.Uri.file(path.join(globalDir, 'x.unmatched'));
      const first = await resolve(provider, uri);
      await settle();
      assert.deepStrictEqual(reopened, [uri.toString()]);
      assert.strictEqual(messages.length, 1);
      assert.ok(!first.webview.html.includes('No board for this file'));
      first.dispose();
      const second = await resolve(provider, uri);
      await settle();
      assert.strictEqual(reopened.length, 1, 'the guard refuses a second reopen');
      assert.ok(second.webview.html.includes('No board for this file'));
      second.dispose();
      now += 6000;
      (await resolve(provider, uri)).dispose();
      await settle();
      assert.strictEqual(reopened.length, 2);
    });

    test('an explicit Open With on a file no mapping names still shows the page', async () => {
      const { provider, reopened } = fallbackProvider({ workbench: { '*.other': 'persephoneBoards.binaryEditor', '*.unmatched': 'some.other.editor' } });
      const panel = await resolve(provider, vscode.Uri.file(path.join(globalDir, 'y.unmatched')));
      await settle();
      assert.deepStrictEqual(reopened, []);
      assert.ok(panel.webview.html.includes('command:persephoneBoards.reopenAsText?'));
      panel.dispose();
    });
  });

  suite('through the live extension', () => {
    const config = () => vscode.workspace.getConfiguration('persephoneBoards');
    let previous: unknown;
    const tabsOf = (uri: vscode.Uri, viewType: string): vscode.Tab[] =>
      vscode.window.tabGroups.all
        .flatMap((group) => group.tabs)
        .filter((tab) => tab.input instanceof vscode.TabInputCustom && tab.input.viewType === viewType && tab.input.uri.toString() === uri.toString());

    suiteSetup(async () => {
      previous = config().inspect<string[]>('boardFolders')?.globalValue;
      await config().update('boardFolders', [SAMPLE_BOARD], vscode.ConfigurationTarget.Global);
      await vscode.commands.executeCommand('persephoneBoards.refresh');
    });

    suiteTeardown(async () => {
      await config().update('boardFolders', previous, vscode.ConfigurationTarget.Global);
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    });

    test('openWith the binary view type opens a custom tab and reopenAsText closes it', async () => {
      const uri = vscode.Uri.file(SAMPLE_BYTES);
      await vscode.commands.executeCommand('vscode.openWith', uri, 'persephoneBoards.binaryEditor');
      assert.strictEqual(tabsOf(uri, 'persephoneBoards.binaryEditor').length, 1);
      await vscode.commands.executeCommand('persephoneBoards.reopenAsText', uri.toString());
      assert.strictEqual(tabsOf(uri, 'persephoneBoards.binaryEditor').length, 0, 'the board tab is closed');
    });
  });
});
