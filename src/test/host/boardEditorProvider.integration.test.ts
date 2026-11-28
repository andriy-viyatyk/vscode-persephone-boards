import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardEntry, BoardLogger } from '../../board/boardEntry';
import { BoardRegistry } from '../../board/boardRegistry';
import { PageRegistry } from '../../debug/pageRegistry';
import { BoardEditorChoices } from '../../host/boardEditorChoices';
import { BoardEditorProvider, EDITOR_VIEW_TYPE } from '../../host/boardEditorProvider';
import { BoardHost } from '../../host/boardHost';
import type { BoardHostContext, BoardPanelHooks } from '../../host/boardPanelHooks';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';

const BOARDS = path.resolve(__dirname, '../../../test-fixtures/boards');
const FILES = path.resolve(__dirname, '../../../test-fixtures/files');
const noLog: BoardLogger = { info: () => undefined, warn: () => undefined };
const cancellation = new vscode.CancellationTokenSource().token;

function customTabs(uri: vscode.Uri): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter((tab) => tab.input instanceof vscode.TabInputCustom && tab.input.viewType === EDITOR_VIEW_TYPE && tab.input.uri.toString() === uri.toString());
}

function textTabs(uri: vscode.Uri): vscode.Tab[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri.toString());
}

suite('BoardEditorProvider integration', () => {
  let registry: BoardRegistry;
  let globalDir: string;
  let extensionUri: vscode.Uri;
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

  const fixtureUri = (name: string) => vscode.Uri.file(path.join(FILES, name));

  function makeProvider(
    registryToUse: BoardRegistry,
    pick?: (candidates: readonly BoardEntry[]) => BoardEntry | undefined,
    pages?: PageRegistry,
  ) {
    const picks: (readonly BoardEntry[])[] = [];
    const provider = new BoardEditorProvider({
      registry: registryToUse,
      extensionUri,
      log: noLog,
      hooks,
      choices: new BoardEditorChoices(new FakeMemento()),
      pages,
      pickBoard: (candidates) => {
        picks.push(candidates);
        return Promise.resolve(pick?.(candidates));
      },
    });
    return { provider, picks };
  }

  async function resolve(provider: BoardEditorProvider, uri: vscode.Uri): Promise<vscode.WebviewPanel> {
    const document = await vscode.workspace.openTextDocument(uri);
    const panel = vscode.window.createWebviewPanel('persephoneBoards.testEditor', 'test', vscode.ViewColumn.Active, { enableScripts: true });
    await provider.resolveCustomTextEditor(document, panel, cancellation);
    return panel;
  }

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-editor-'));
    const folders = ['editor-text', 'editor-tie-a', 'editor-tie-b'].map((name) => path.join(BOARDS, name));
    registry = new BoardRegistry(fixtureEnvironment(folders, globalDir), noLog);
    await registry.refresh();
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    extensionUri = extension.extensionUri;
  });

  suiteTeardown(async () => {
    registry.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(globalDir, { recursive: true, force: true });
  });

  setup(() => {
    hookCalls.head.length = 0;
    hookCalls.attach.length = 0;
    hookCalls.disposed = 0;
  });

  test('a matching board loads with the board meta, CSP and base; hooks see the editor host', async () => {
    const { provider } = makeProvider(registry);
    const uri = fixtureUri('sample.fixture');
    const panel = await resolve(provider, uri);
    const html = panel.webview.html;
    assert.ok(html.includes('name="board-id"'));
    assert.ok(html.includes('Content-Security-Policy'));
    assert.ok(html.includes('<base href='));
    assert.strictEqual(hookCalls.head.length, 1);
    assert.strictEqual(hookCalls.attach.length, 1);
    for (const host of [hookCalls.head[0], hookCalls.attach[0]]) {
      assert.strictEqual(host.kind, 'editor');
      assert.ok(host.kind === 'editor' && host.document.uri.toString() === uri.toString());
    }
    assert.strictEqual(hookCalls.disposed, 0);
    panel.dispose();
    assert.strictEqual(hookCalls.disposed, 1);
  });

  test('an editor registers an editor page with the document URI and visibility; closing the editor removes it', async () => {
    const pages = new PageRegistry();
    const { provider } = makeProvider(registry, undefined, pages);
    const uri = fixtureUri('sample.fixture');
    const panel = await resolve(provider, uri);
    const [page] = pages.list();
    assert.ok(page);
    assert.strictEqual(page.kind, 'editor');
    assert.strictEqual(page.file?.toString(), uri.toString());
    assert.strictEqual(page.entry.name, 'Fixture Text');
    assert.strictEqual(typeof page.visible, 'boolean');
    panel.dispose();
    assert.strictEqual(pages.list().length, 0);
    assert.strictEqual(page.visible, false, 'a disposed webview reads as not visible');
    pages.dispose();
  });

  test('editor panels are not tracked by BoardHost', async () => {
    const { provider } = makeProvider(registry);
    const host = new BoardHost(registry, extensionUri, noLog, undefined, false);
    const panel = await resolve(provider, fixtureUri('sample.fixture'));
    assert.strictEqual(host.list().length, 0);
    panel.dispose();
    host.dispose();
  });

  test('a tie asks once, loads the chosen board and remembers the answer', async () => {
    const { provider, picks } = makeProvider(registry, (candidates) => candidates[1]);
    const uri = fixtureUri('sample.tie');
    const first = await resolve(provider, uri);
    assert.strictEqual(picks.length, 1);
    assert.deepStrictEqual(picks[0].map((entry) => entry.name), ['Fixture Tie A', 'Fixture Tie B']);
    assert.ok(first.webview.html.includes('content="test/editor-tie-b"') || first.webview.html.includes('editor-tie-b'));
    const second = await resolve(provider, uri);
    assert.strictEqual(picks.length, 1, 'second resolve must use the remembered choice');
    assert.ok(second.webview.html.includes('editor-tie-b'));
    first.dispose();
    second.dispose();
  });

  test('a cancelled pick shows the no-board page', async () => {
    const { provider, picks } = makeProvider(registry, () => undefined);
    const panel = await resolve(provider, fixtureUri('sample.tie'));
    assert.strictEqual(picks.length, 1);
    assert.ok(panel.webview.html.includes('command:persephoneBoards.reopenAsText'));
    assert.strictEqual(hookCalls.attach.length, 0);
    panel.dispose();
  });

  test('no matching board shows the no-board page with the reopen link', async () => {
    const { provider } = makeProvider(registry);
    const panel = await resolve(provider, fixtureUri('sample.nomatch'));
    assert.ok(panel.webview.html.includes('command:persephoneBoards.reopenAsText?'));
    assert.ok(panel.webview.html.includes(encodeURIComponent(JSON.stringify([fixtureUri('sample.nomatch').toString()])).slice(0, 20)));
    panel.dispose();
  });

  test('an empty registry is scanned before resolving', async () => {
    const lateRegistry = new BoardRegistry(fixtureEnvironment([path.join(BOARDS, 'editor-text')], globalDir), noLog);
    try {
      assert.strictEqual(lateRegistry.list().length, 0);
      const { provider } = makeProvider(lateRegistry);
      const panel = await resolve(provider, fixtureUri('sample.fixture'));
      assert.ok(panel.webview.html.includes('name="board-id"'));
      panel.dispose();
    } finally {
      lateRegistry.dispose();
    }
  });

  suite('through the live extension', () => {
    const config = () => vscode.workspace.getConfiguration('persephoneBoards');
    let previous: unknown;

    suiteSetup(async () => {
      previous = config().inspect<string[]>('boardFolders')?.globalValue;
      await config().update('boardFolders', [BOARDS], vscode.ConfigurationTarget.Global);
      await vscode.commands.executeCommand('persephoneBoards.refresh');
    });

    suiteTeardown(async () => {
      await config().update('boardFolders', previous, vscode.ConfigurationTarget.Global);
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    });

    test('openWith opens a custom editor tab, reopenAsText replaces it with a text tab, and a split is recorded', async () => {
      const uri = fixtureUri('sample.fixture');
      await vscode.commands.executeCommand('vscode.openWith', uri, EDITOR_VIEW_TYPE);
      assert.strictEqual(customTabs(uri).length, 1);

      await vscode.commands.executeCommand('vscode.openWith', uri, EDITOR_VIEW_TYPE, vscode.ViewColumn.Beside);
      // Recorded in the task notes: how many custom tabs VS Code allows for one document.
      console.log(`[US-008] custom tabs for one document after opening beside: ${customTabs(uri).length}`);
      assert.ok(customTabs(uri).length >= 1);

      const before = customTabs(uri).length;
      await vscode.commands.executeCommand('persephoneBoards.reopenAsText', uri.toString());
      assert.ok(textTabs(uri).length >= 1, 'a text editor tab exists after reopenAsText');
      assert.strictEqual(customTabs(uri).length, before - 1, 'the replaced board tab is closed');
      const activeGroupBoardTabs = vscode.window.tabGroups.activeTabGroup.tabs.filter((tab) => customTabs(uri).includes(tab));
      assert.strictEqual(activeGroupBoardTabs.length, 0, 'no board tab left in the group that was reopened as text');
    });
  });
});
