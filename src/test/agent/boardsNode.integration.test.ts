/* eslint-disable @typescript-eslint/no-explicit-any -- node results are untyped JSON in these tests */
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createAgentTree, NODE_ENTRIES } from '../../agent/agentTree';
import { createBoardsNode } from '../../agent/nodes/boardsNode';
import { createPageReloader } from '../../agent/vscode/pageReloader';
import { createVsCodeBoardsPort } from '../../agent/vscode/boardsPort';
import { createVsCodePagesPort } from '../../agent/vscode/pagesPort';
import { mergedBoardAssociations } from '../../associations/editorAssociationsSettings';
import type { BoardLogger } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { boardFeatures, buildBootMeta } from '../../bridge/bootContext';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { PageRegistry } from '../../debug/pageRegistry';
import { ProcessRegistry } from '../../execute/processRegistry';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { BoardEditorChoices } from '../../host/boardEditorChoices';
import { BoardEditorProvider } from '../../host/boardEditorProvider';
import { BoardHost } from '../../host/boardHost';
import type { BoardPanelHooks } from '../../host/boardPanelHooks';
import type { Timers } from '../../agent/waitFor';
import { FakeStore } from '../associations/fakeAssociationStore';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { createTestPermissions } from '../helpers/testPermissions';

const FIXTURES = path.resolve(__dirname, '../../../test-fixtures/boards');
const TEMPLATES_DIR = path.resolve(__dirname, '../../../templates');
const log: BoardLogger = { info: () => undefined, warn: () => undefined };
const cancellation = new vscode.CancellationTokenSource().token;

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

/** The node's 10 s open race shortened to 400 ms, so the pending case does not wait for real. */
const shortTimers: Timers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms >= 10_000 ? 400 : ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

suite('boards node integration (real boards, pages and templates)', () => {
  let tmpWorkspace: string;
  let tmpGlobal: string;
  let registry: BoardRegistry;
  let host: BoardHost;
  let pages: PageRegistry;
  let provider: BoardEditorProvider;
  let permissions: ReturnType<typeof createTestPermissions>;
  let store: FakeStore;
  let boards: any;
  let boardsShort: any;
  let boardsPort: ReturnType<typeof createVsCodeBoardsPort>;
  let pagesPort: ReturnType<typeof createVsCodePagesPort>;
  let pagesNode: any;
  const slotCalls: string[] = [];
  const extensionUri = (): vscode.Uri => {
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    return extension.extensionUri;
  };

  suiteSetup(async () => {
    tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-node-ws-'));
    tmpGlobal = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-node-global-'));
    const environment = { ...fixtureEnvironment([path.join(FIXTURES, 'perm')], tmpGlobal), workspaceFolders: () => [vscode.Uri.file(tmpWorkspace)] };
    registry = new BoardRegistry(environment, log);
    await registry.refresh();
    permissions = createTestPermissions();
    pages = new PageRegistry();
    const services: BridgeServices = {
      state: new BoardStateStore(new FakeMemento()),
      settings: createFakeSettings(),
      themeKind: () => 'dark',
      permissions: permissions.service,
    };
    const processes = new ProcessRegistry();
    const hooks: BoardPanelHooks = {
      beforeLoad: (entry, hostContext) => permissions.service.ensure(entry, hostContext.mode ?? 'ask'),
      headFragments: (entry, hostContext) => [
        buildBootMeta({ themeKind: services.themeKind(), features: boardFeatures(hostContext.kind, permissions.service.effective(entry), entry) }),
      ],
      networkAccess: (entry) => permissions.service.effective(entry).effective.network,
      attach: (panel, entry, hostContext, page) =>
        attachBoardBridge(panel, entry, hostContext, services, log, {
          processes,
          extensionVersion: '0.0.0-test',
          onBridgeError: page ? (info) => page.recordBridgeError(info) : undefined,
        }),
    };
    host = new BoardHost(registry, extensionUri(), log, hooks, false, undefined, pages);
    const choices = new BoardEditorChoices(new FakeMemento());
    provider = new BoardEditorProvider({ registry, extensionUri: extensionUri(), log, hooks, choices, pages });
    store = new FakeStore();
    store.workspace = true;
    const reloader = createPageReloader({ pages, registry, host });
    boardsPort = createVsCodeBoardsPort({
      registry,
      host,
      pages,
      permissions: permissions.service,
      slots: {
        assignments: () => ({}),
        assign: async (definition) => {
          slotCalls.push(`assign ${definition.id}`);
        },
        reveal: async (definition) => {
          slotCalls.push(`reveal ${definition.id}`);
        },
      },
      associations: { store, current: () => mergedBoardAssociations(store) },
      choices,
      extensionUri: extensionUri(),
      locations: { workspace: () => vscode.Uri.file(tmpWorkspace), user: () => vscode.Uri.file(path.join(tmpGlobal, 'boards')) },
      reloader,
    });
    pagesPort = createVsCodePagesPort({ pages, reloader });
    boards = createBoardsNode({ port: boardsPort, pages: pagesPort });
    boardsShort = createBoardsNode({ port: boardsPort, pages: pagesPort, timers: shortTimers });
    pagesNode = boards.pages;
    // The real tree, built with the same ports, still builds and lists the node.
    assert.ok(createAgentTree(NODE_ENTRIES, { boards: boardsPort, pages: pagesPort }).aiVision.overview?.includes('- boards:'));
  });

  suiteTeardown(async () => {
    host.dispose();
    pages.dispose();
    registry.dispose();
    permissions.service.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    for (const folder of [tmpWorkspace, tmpGlobal]) {
      try {
        fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // a file watcher may still hold the folder; the OS temp cleanup removes it later
      }
    }
  });

  const refOf = (text: string, needle: string): string => {
    const line = text.split('\n').find((candidate) => candidate.includes(needle));
    const ref = line && /\[(e\d+)\]/.exec(line)?.[1];
    assert.ok(ref, `no ref on a line containing ${needle} in:\n${text}`);
    return ref;
  };
  const page = (id: string): any => pagesNode.aiVision.index(id);

  async function checkSkeleton(name: string, template: string, opensAs: string[]): Promise<void> {
    const created = await boards.create(name, { template });
    assert.strictEqual(created.created, true);
    assert.strictEqual(created.registered, true);
    assert.strictEqual(created.status, 'ok');
    assert.deepStrictEqual(created.issues, []);
    assert.strictEqual(created.id, `local/${name}`);
    assert.strictEqual(created.source, 'workspace');
    assert.strictEqual(created.folder.toLowerCase(), path.join(tmpWorkspace, '.boards', name).toLowerCase());
    assert.deepStrictEqual(created.files, ['board-manifest.json', 'index.html', 'app.js']);
    const entry = registry.list().find((candidate) => candidate.name === name);
    assert.ok(entry && entry.status === 'ok' && entry.hasEntryHtml);
    const written = fs.readFileSync(path.join(tmpWorkspace, '.boards', name, 'board-manifest.json'), 'utf8');
    assert.ok(!written.includes('{{'));
    assert.deepStrictEqual(parseBoardManifest(JSON.parse(written)).issues, []);
    const summary = boards.aiVision.index(name).aiVision.summarize();
    assert.deepStrictEqual(summary.opensAs, opensAs);
    assert.strictEqual(summary.permissions.state, 'none');
    assert.deepStrictEqual(summary.permissions.requested, []);
    assert.strictEqual(summary.author, 'local');
    const listing = await boards.aiVision.index(name).files();
    assert.deepStrictEqual(listing.items.map((item: any) => item.path), ['app.js', 'board-manifest.json', 'index.html']);
    assert.ok(fs.readdirSync(path.join(TEMPLATES_DIR, template)).length === 3);
  }

  async function checkPage(pageId: string, name: string, needles: string[]): Promise<{ text: string }> {
    await waitFor(() => (page(pageId).errors.loaded ? true : undefined), `${pageId} loaded`);
    assert.deepStrictEqual(page(pageId).errors.entries, [], `errors of ${name}`);
    const snapshot = await page(pageId).snapshot();
    assert.strictEqual(snapshot.untrusted.startsWith('Board page content.'), true);
    for (const needle of [`heading "${name}"`, ...needles]) {
      assert.ok(snapshot.snapshot.includes(needle), `${name}: missing ${needle} in\n${snapshot.snapshot}`);
    }
    assert.ok(/\[e\d+\]/.test(snapshot.snapshot), `${name}: no interactive ref`);
    assert.deepStrictEqual(page(pageId).errors.entries, [], `errors of ${name} after snapshot`);
    return { text: snapshot.snapshot };
  }

  test('basic: create, open as a tab, no console errors, snapshot and click work', async () => {
    await checkSkeleton('tmpl-basic', 'basic', ['tab', 'view']);
    const opened = await boards.aiVision.index('tmpl-basic').open();
    assert.strictEqual(opened.opened, true);
    assert.strictEqual(opened.as, 'tab');
    assert.strictEqual(opened.loaded, true);
    const { text } = await checkPage(opened.page, 'tmpl-basic', ['button "Increment"', 'button "Reset"']);
    await page(opened.page).click(refOf(text, 'button "Increment"'));
    const evaluated = await page(opened.page).eval("document.getElementById('count').textContent");
    assert.strictEqual(evaluated.value, '1');
    assert.deepStrictEqual(page(opened.page).errors.entries, []);
    const again = await boards.aiVision.index('tmpl-basic').open();
    assert.strictEqual(again.alreadyOpen, true);
    assert.strictEqual(again.page, opened.page);
  });

  test('view: create and load (as a tab: a real sidebar view needs the live extension, see the task Notes); add an item', async () => {
    await checkSkeleton('tmpl-view', 'view', ['tab', 'view']);
    const opened = await boards.aiVision.index('tmpl-view').open();
    const { text } = await checkPage(opened.page, 'tmpl-view', ['textbox "New item"', 'button "Add"']);
    await page(opened.page).type(refOf(text, 'textbox "New item"'), 'buy milk', { submit: true });
    await waitFor(async () => ((await page(opened.page).snapshot()).snapshot.includes('buy milk') ? true : undefined), 'the new item');
    assert.deepStrictEqual(page(opened.page).errors.entries, []);
  });

  test('editor: create with a file mask, load as a file editor and edit the document text', async () => {
    const created = await boards.create('tmpl-editor', { template: 'editor', fileMask: '*.example' });
    assert.strictEqual(created.fileMask, '*.example');
    assert.strictEqual(created.registered, true);
    assert.strictEqual(created.status, 'ok');
    assert.deepStrictEqual(created.issues, []);
    const summary = boards.aiVision.index('tmpl-editor').aiVision.summarize();
    assert.deepStrictEqual(summary.opensAs, ['editor', 'tab', 'view']);
    assert.deepStrictEqual(summary.manifest.fileMasks, ['*.example']);
    assert.strictEqual(summary.manifest.editorPriority, 10);
    await assert.rejects(boards.aiVision.index('tmpl-editor').open(), /is a file editor \(\*\.example\)/);

    const file = path.join(tmpWorkspace, 'x.example');
    fs.writeFileSync(file, 'hello');
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const panel = vscode.window.createWebviewPanel('persephoneBoards.testEditor', 'test', vscode.ViewColumn.Active, { enableScripts: true });
    await provider.resolveCustomTextEditor(document, panel, cancellation);
    const record = await waitFor(() => pages.list().find((candidate) => candidate.kind === 'editor' && candidate.entry.name === 'tmpl-editor'), 'the editor page');
    assert.ok(record.file);
    await waitFor(async () => ((await page(record.id).eval("document.getElementById('text').value")).value.includes('hello') ? true : undefined), 'the document text');
    const { text } = await checkPage(record.id, 'x.example', ['textbox "Document text"', 'button "Save"']);
    await page(record.id).type(refOf(text, 'textbox "Document text"'), 'changed');
    await waitFor(() => (document.getText() === 'changed' ? true : undefined), 'the document edit');
    assert.deepStrictEqual(page(record.id).errors.entries, []);
    const listed: any = await boards.list();
    assert.ok(listed.items.find((item: any) => item.ref === 'tmpl-editor').pages.includes(record.id));
  });

  test('create refusals: existing folder, duplicate identity, invalid name, template, mask, no workspace', async () => {
    await assert.rejects(boards.create('tmpl-basic'), /already exists; pick another name or edit it in place/);
    fs.mkdirSync(path.join(tmpWorkspace, '.boards', 'taken'));
    await assert.rejects(boards.create('taken'), /already exists/);
    assert.strictEqual(fs.readdirSync(path.join(tmpWorkspace, '.boards', 'taken')).length, 0, 'an existing folder is not touched');
    // The same identity in another source loses silently, so it is refused up front.
    fs.mkdirSync(path.join(tmpGlobal, 'boards', 'dup'), { recursive: true });
    fs.writeFileSync(path.join(tmpGlobal, 'boards', 'dup', 'board-manifest.json'), JSON.stringify({ schemaVersion: 1, name: 'dup', author: 'local' }));
    await registry.refresh();
    await assert.rejects(boards.create('dup'), /A board named "dup" already exists at .*dup/);
    for (const bad of ['a/b', '..', 'NUL', '', 'x'.repeat(65)]) {
      await assert.rejects(boards.create(bad), /"name" must be|reserved Windows/, bad);
    }
    await assert.rejects(boards.create('fine-name', { template: 'fancy' }), /"template" must be one of/);
    await assert.rejects(boards.create('fine-name', { fileMask: '*.a' }), /only for the editor template/);
    assert.ok(!fs.existsSync(path.join(tmpWorkspace, '.boards', 'fine-name')));
    // No workspace folder: the main launch has none, so the default port location is refused.
    const noWorkspace = createVsCodeBoardsPort({
      registry,
      host,
      pages,
      permissions: permissions.service,
      slots: { assignments: () => ({}), assign: async () => undefined, reveal: async () => undefined },
      associations: { store, current: () => ({}) },
      choices: new BoardEditorChoices(new FakeMemento()),
      extensionUri: extensionUri(),
      locations: { workspace: () => undefined, user: () => vscode.Uri.file(path.join(tmpGlobal, 'boards')) },
      reloader: createPageReloader({ pages, registry, host }),
    });
    const bare = createBoardsNode({ port: noWorkspace, pages: createVsCodePagesPort({ pages, reloader: createPageReloader({ pages, registry, host }) }) });
    await assert.rejects(bare.create('ws-less'), /No workspace folder is open\. Use \{ location: "user" \} or open a folder\./);
    const user: any = await bare.create('user-made', { location: 'user' });
    assert.strictEqual(user.source, 'user');
    assert.strictEqual(user.registered, true);
    assert.match(user.note, /global storage/);
  });

  test('list and search find a board written with plain file tools, with no watcher wait', async () => {
    const folder = path.join(tmpWorkspace, '.boards', 'by-hand');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'board-manifest.json'), JSON.stringify({ schemaVersion: 1, name: 'by-hand', description: 'handmade', permissions: {} }));
    const found: any = await boards.search('handmade');
    assert.deepStrictEqual(found.items.map((item: any) => item.ref), ['by-hand']);
    assert.strictEqual(found.items[0].status, 'noEntry');
    assert.deepStrictEqual(found.items[0].opensAs, []);
    await assert.rejects(boards.aiVision.index('by-hand').open(), /has no index\.html/);
    const listed: any = await boards.list();
    assert.ok(listed.total >= 4);
  });

  test('files rejects ".." and lists subfolders', async () => {
    fs.mkdirSync(path.join(tmpWorkspace, '.boards', 'tmpl-basic', 'sub', 'deep'), { recursive: true });
    fs.writeFileSync(path.join(tmpWorkspace, '.boards', 'tmpl-basic', 'sub', 'deep', 'a.txt'), 'x');
    const node = boards.aiVision.index('tmpl-basic');
    await assert.rejects(node.files('..'), /no "\.\."/);
    await assert.rejects(node.files('nope'), /does not exist/);
    await assert.rejects(node.files('index.html'), /is a file, not a folder/);
    const sub = await node.files('sub', { recursive: true });
    assert.deepStrictEqual(sub.items.map((item: any) => item.path), ['sub/deep', 'sub/deep/a.txt']);
    const limited = await node.files('', { recursive: true, limit: 2 });
    assert.strictEqual(limited.shown, 2);
    assert.ok(limited.total > 2);
  });

  test('sidebar and panel open plan a free slot, reveal it, and report no page while the view is not resolved', async () => {
    slotCalls.length = 0;
    const result = await boards.aiVision.index('tmpl-basic').open({ as: 'sidebar' });
    assert.deepStrictEqual(slotCalls, ['assign sidebar1', 'reveal sidebar1']);
    assert.strictEqual(result.opened, true);
    assert.strictEqual(result.loaded, false);
  });

  test('a board that asks for permissions: open answers pending, then the page loads once the user answers', async () => {
    permissions.answers.prompt = true;
    permissions.answers.promptDelayMs = 1500;
    const node = boardsShort.aiVision.index('Fixture Perm');
    assert.strictEqual(node.aiVision.summarize().permissions.state, 'ungranted');
    const result = await node.open();
    assert.strictEqual(result.opened, false);
    assert.strictEqual(result.pending, true);
    assert.match(result.note, /Waiting for the user to answer the permission prompt for: Run programs and scripts/);
    assert.strictEqual(result.permissions.state, 'ungranted');
    const record = await waitFor(() => pages.list().find((candidate) => candidate.entry.name === 'Fixture Perm'), 'the perm page');
    await waitFor(() => (record.loaded ? true : undefined), 'the page after the prompt was answered');
    assert.strictEqual(node.aiVision.summarize().permissions.state, 'granted');
    assert.strictEqual(permissions.prompts.length, 1);
  });

  test('page reload clears the buffer and leaves a marker; refs of the old load are invalid', async () => {
    const live = pages.list().find((candidate) => candidate.entry.name === 'tmpl-basic' && candidate.kind === 'tab');
    assert.ok(live);
    await page(live.id).eval('console.log("before reload")');
    await waitFor(() => (page(live.id).console().entries.some((entry: any) => entry.text === 'before reload') ? true : undefined), 'the console line');
    const reloaded = await page(live.id).reload();
    assert.strictEqual(reloaded.reloaded, true);
    assert.strictEqual(reloaded.loaded, true);
    const after = page(live.id).console();
    assert.ok(after.entries.some((entry: any) => entry.kind === 'marker'));
    assert.ok(!after.entries.some((entry: any) => entry.text === 'before reload'));
    assert.ok(after.reloads >= 1);
    await assert.rejects(page(live.id).click('e1'), /\[(no-snapshot|stale-ref)\] Call snapshot/);
  });

  test('board reload: a changed manifest reopens a tab (new page id) and flags an editor page', async () => {
    const tab = pages.list().find((candidate) => candidate.entry.name === 'tmpl-basic' && candidate.kind === 'tab');
    assert.ok(tab);
    const manifestPath = path.join(tmpWorkspace, '.boards', 'tmpl-basic', 'board-manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, description: 'changed description' }, null, 2));
    const result = await boards.aiVision.index('tmpl-basic').reload();
    assert.strictEqual(result.pages.length, 1);
    assert.strictEqual(result.pages[0].reopened, true);
    assert.notStrictEqual(result.pages[0].id, tab.id);
    assert.match(result.note, /closed and opened again/);
    assert.strictEqual(pages.get(tab.id), undefined);
    assert.ok(pages.wasClosed(tab.id));
    await assert.rejects(async () => pagesNode.aiVision.index(tab.id), /was closed/);
    assert.strictEqual(pages.get(result.pages[0].id)?.loaded, true);

    const editorManifestPath = path.join(tmpWorkspace, '.boards', 'tmpl-editor', 'board-manifest.json');
    const editorManifest = JSON.parse(fs.readFileSync(editorManifestPath, 'utf8'));
    fs.writeFileSync(editorManifestPath, JSON.stringify({ ...editorManifest, description: 'changed too' }, null, 2));
    const editor = await boards.aiVision.index('tmpl-editor').reload();
    assert.strictEqual(editor.pages[0].manifestChanged, true);
    assert.match(editor.note, /close the view or editor and open\(\) the board again/);
    await assert.rejects(boards.aiVision.index('by-hand').reload(), /is not open/);
  });

  test('associate and dissociate go through the settings functions; a foreign editor needs replace: true', async () => {
    const node = boards.aiVision.index('tmpl-editor');
    store.values.workbench.workspace = { '*.example': 'other.editor' };
    await assert.rejects(node.associate('*.example'), /already bound to "other\.editor" in the workspace settings\. Pass \{ replace: true \}/);
    assert.strictEqual(store.writes.length, 0);
    await assert.rejects(node.associate('*.md'), /not an editable file mask/);
    const done = await node.associate('*.example', { replace: true });
    assert.strictEqual(done.associated, true);
    assert.strictEqual(done.target, 'workspace');
    assert.deepStrictEqual(store.values.persephoneBoards.workspace, { '*.example': 'local/tmpl-editor' });
    assert.strictEqual((store.values.workbench.workspace as Record<string, string>)['*.example'], 'persephoneBoards.editor');
    assert.deepStrictEqual(node.aiVision.summarize().defaultEditorFor, [{ mask: '*.example', target: 'workspace' }]);
    const removed = await node.dissociate();
    assert.deepStrictEqual(removed.removed, [{ mask: '*.example', target: 'workspace' }]);
    assert.deepStrictEqual(node.aiVision.summarize().defaultEditorFor, []);
  });
});
