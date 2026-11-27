/* eslint-disable @typescript-eslint/no-explicit-any -- bridge replies are untyped JSON in this test */
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { BoardDocumentSync } from '../../bridge/boardDocumentSync';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { featuresForHost } from '../../bridge/bootContext';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { FakeMemento } from '../helpers/fakeMemento';
import { createTestPermissions } from '../helpers/testPermissions';
import { createFakeSettings } from '../helpers/fakeSettings';

const log = { info: () => undefined, warn: () => undefined };
const services: BridgeServices = {
  state: new BoardStateStore(new FakeMemento()),
  settings: createFakeSettings(), themeKind: () => 'dark',
  permissions: createTestPermissions().service,
};
const DEBOUNCE = 10;

const entry: BoardEntry = {
  key: '/boards/b',
  id: 'b',
  folder: { fsPath: '/boards/b' } as vscode.Uri,
  source: 'folders',
  status: 'ok',
  name: 'b',
  manifest: parseBoardManifest({ schemaVersion: 1, name: 'b' }),
  issues: [],
  hasEntryHtml: true,
};

interface Reply {
  result?: any;
  error?: { code: string; message: string };
}

/** A board panel over a fake webview; talks to the real bridge, sync and TextDocument. */
class FakePanel {
  readonly events: { event: string; data: any }[] = [];
  private handler: ((message: unknown) => void) | undefined;
  private nextId = 1;
  private readonly pending = new Map<number, (reply: Reply) => void>();
  private readonly attached: vscode.Disposable;

  readonly webview = {
    onDidReceiveMessage: (listener: (message: unknown) => void) => {
      this.handler = listener;
      return { dispose: () => (this.handler = undefined) };
    },
    postMessage: async (message: any): Promise<boolean> => {
      if (typeof message.id === 'number') {
        this.pending.get(message.id)?.({ result: message.result, error: message.error });
      } else {
        this.events.push({ event: message.event, data: message.data });
      }
      return true;
    },
  };

  constructor(document: vscode.TextDocument | undefined) {
    this.attached = attachBoardBridge(
      { webview: this.webview as unknown as vscode.Webview },
      entry,
      document ? { kind: 'editor', document } : { kind: 'tab' },
      services,
      log,
      { documentDebounceMs: DEBOUNCE },
    );
  }

  call(method: string, params?: unknown): Promise<Reply> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.handler?.({ channel: 'board', v: 1, id, method, params });
    });
  }

  async ok(method: string, params?: unknown): Promise<any> {
    const reply = await this.call(method, params);
    assert.strictEqual(reply.error, undefined, `${method}: ${reply.error?.message}`);
    return reply.result;
  }

  of(event: string): any[] {
    return this.events.filter((e) => e.event === event).map((e) => e.data);
  }

  dispose(): void {
    this.attached.dispose();
  }
}

async function waitFor(condition: () => boolean, what: string, timeoutMs = 10000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Negative assertions need the debounce window to pass. */
const quiet = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, DEBOUNCE * 15));

suite('BoardDocumentSync integration', () => {
  let dir: string;
  let counter = 0;
  const panels: FakePanel[] = [];

  suiteSetup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-doc-'));
  });

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  teardown(() => {
    panels.splice(0).forEach((panel) => panel.dispose());
  });

  async function open(content: string): Promise<{ file: string; document: vscode.TextDocument }> {
    const file = path.join(dir, `doc${counter++}.txt`);
    fs.writeFileSync(file, content);
    return { file, document: await vscode.workspace.openTextDocument(vscode.Uri.file(file)) };
  }

  function panelFor(document: vscode.TextDocument): FakePanel {
    const panel = new FakePanel(document);
    panels.push(panel);
    return panel;
  }

  const foreignReplaceAll = (document: vscode.TextDocument, text: string): Thenable<boolean> => {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), text);
    return vscode.workspace.applyEdit(edit);
  };

  test('setText changes the text, dirties, posts dirty and no change to the same panel', async () => {
    const { document } = await open('base\nline2\n');
    const panel = panelFor(document);
    assert.strictEqual(await panel.ok('document.getText').then((r) => r.text), 'base\nline2\n');
    const result = await panel.ok('document.setText', { text: 'base\nchanged\n' });
    assert.strictEqual(result.changed, true);
    assert.strictEqual(result.version, document.version);
    assert.strictEqual(document.getText(), 'base\nchanged\n');
    assert.strictEqual(document.isDirty, true);
    await waitFor(() => panel.of('document.dirty').length > 0, 'dirty event');
    assert.deepStrictEqual(panel.of('document.dirty'), [{ isDirty: true }]);
    await quiet();
    assert.deepStrictEqual(panel.of('document.change'), []);
  });

  test('two panels on one document: the other gets the change, the author does not', async () => {
    const { document } = await open('a\n');
    const a = panelFor(document);
    const b = panelFor(document);
    await a.ok('document.getText');
    await b.ok('document.getText');
    await a.ok('document.setText', { text: 'a\nb\n' });
    await waitFor(() => b.of('document.change').length > 0, 'change on B');
    assert.deepStrictEqual(b.of('document.change').map((c) => [c.reason, c.text]), [['edit', 'a\nb\n']]);
    await quiet();
    assert.deepStrictEqual(a.of('document.change'), []);
  });

  test('a foreign edit reaches every panel', async () => {
    const { document } = await open('one\n');
    const a = panelFor(document);
    const b = panelFor(document);
    await a.ok('document.getText');
    await b.ok('document.getText');
    assert.strictEqual(await foreignReplaceAll(document, 'two\n'), true);
    await waitFor(() => a.of('document.change').length > 0 && b.of('document.change').length > 0, 'both panels');
    for (const panel of [a, b]) {
      assert.deepStrictEqual(panel.of('document.change').map((c) => [c.reason, c.text]), [['edit', 'two\n']]);
    }
  });

  test('undo and redo reach the board with their reason; dirty follows', async () => {
    const { document } = await open('base\n');
    const panel = panelFor(document);
    await panel.ok('document.getText');
    await vscode.window.showTextDocument(document);
    await panel.ok('document.setText', { text: 'changed\n' });
    await waitFor(() => panel.of('document.dirty').length === 1, 'dirty true');
    await vscode.commands.executeCommand('undo');
    await waitFor(() => panel.of('document.change').length === 1, 'undo change');
    assert.deepStrictEqual(panel.of('document.change').map((c) => [c.reason, c.text]), [['undo', 'base\n']]);
    await waitFor(() => panel.of('document.dirty').length === 2, 'dirty false');
    assert.deepStrictEqual(panel.of('document.dirty'), [{ isDirty: true }, { isDirty: false }]);
    await vscode.commands.executeCommand('redo');
    await waitFor(() => panel.of('document.change').length === 2, 'redo change');
    assert.deepStrictEqual(panel.of('document.change')[1].reason, 'redo');
    assert.strictEqual(panel.of('document.change')[1].text, 'changed\n');
    assert.deepStrictEqual(panel.of('document.dirty')[2], { isDirty: true });
  });

  test('no-op setText (also LF vs CRLF variants) neither dirties nor bumps the version', async () => {
    const { document } = await open('a\nb\n');
    const panel = panelFor(document);
    const version = document.version;
    for (const text of ['a\nb\n', 'a\r\nb\r\n', 'a\rb\r']) {
      assert.deepStrictEqual(await panel.ok('document.setText', { text }), { changed: false, version });
    }
    assert.strictEqual(document.isDirty, false);
    assert.strictEqual(document.version, version);
  });

  test('CRLF document: LF text out, document EOL in, minimal replace', async () => {
    const { document } = await open('l1\r\nl2\r\nl3\r\n');
    const panel = panelFor(document);
    assert.strictEqual((await panel.ok('document.info')).eol, 'crlf');
    assert.strictEqual((await panel.ok('document.getText')).text, 'l1\nl2\nl3\n');
    await panel.ok('document.setText', { text: 'l1\nXX\nl3\n' });
    assert.strictEqual(document.getText(), 'l1\r\nXX\r\nl3\r\n');
    const info = await panel.ok('document.info');
    assert.deepStrictEqual(Object.keys(info).sort(), ['eol', 'fileName', 'isDirty', 'isUntitled', 'languageId', 'version']);
    assert.ok(info.fileName.startsWith('doc') && !info.fileName.includes(path.sep));
  });

  test('save writes the file, resolves true, posts dirty false', async () => {
    const { file, document } = await open('x\n');
    const panel = panelFor(document);
    await panel.ok('document.setText', { text: 'saved text\n' });
    assert.deepStrictEqual(await panel.ok('document.save'), { saved: true });
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'saved text\n');
    assert.strictEqual(document.isDirty, false);
    await waitFor(() => panel.of('document.dirty').length === 2, 'dirty events');
    assert.deepStrictEqual(panel.of('document.dirty'), [{ isDirty: true }, { isDirty: false }]);
  });

  test('races: concurrent foreign edit is reported; concurrent setTexts apply in order', async () => {
    const { document } = await open('base\n');
    const panel = panelFor(document);
    await panel.ok('document.getText');
    const own = panel.call('document.setText', { text: 'own\n' });
    const foreign = foreignReplaceAll(document, 'foreign\n');
    const [ownReply] = await Promise.all([own, foreign]);
    // VS Code refuses an edit computed against an older version (verify item e): the board sees `internal`.
    assert.ok(!ownReply.error || (ownReply.error.code === 'internal' && /not applied/.test(ownReply.error.message)));
    await waitFor(() => panel.of('document.change').length > 0, 'a change event');
    await quiet();
    const last = panel.of('document.change').at(-1);
    const lf = (text: string): string => text.replace(/\r\n/g, '\n');
    assert.strictEqual(lf(last.text), lf(document.getText()));
    console.log('VERIFY e: own setText racing a foreign edit ->', JSON.stringify(ownReply));

    const first = panel.ok('document.setText', { text: 'first\n' });
    const second = panel.ok('document.setText', { text: 'second\n' });
    await Promise.all([first, second]);
    assert.strictEqual(document.getText(), 'second\n');
  });

  test('events of another document never reach the panel', async () => {
    const mine = await open('mine\n');
    const other = await open('other\n');
    const panel = panelFor(mine.document);
    await panel.ok('document.getText');
    await foreignReplaceAll(other.document, 'changed\n');
    await quiet();
    assert.deepStrictEqual(panel.events, []);
  });

  test('after dispose no events and later calls reject with internal', async () => {
    const { document } = await open('d\n');
    const posted: unknown[] = [];
    const sync = new BoardDocumentSync(document, (event) => posted.push(event), { debounceMs: DEBOUNCE });
    await sync.getText();
    sync.dispose();
    await foreignReplaceAll(document, 'e\n');
    await quiet();
    assert.deepStrictEqual(posted, []);
    await assert.rejects(sync.getText(), (e: any) => e.code === 'internal' && /closed/.test(e.message));
  });

  test('gating: tabs have no document methods; hello and boot features agree', async () => {
    const { document } = await open('g\n');
    const tab = new FakePanel(undefined);
    panels.push(tab);
    assert.strictEqual((await tab.call('document.getText')).error?.code, 'unknown-method');
    assert.deepStrictEqual((await tab.ok('hello')).features, ['state', 'theme']);
    const editor = panelFor(document);
    const hello = await editor.ok('hello');
    assert.deepStrictEqual(hello.features, ['state', 'theme', 'document']);
    assert.strictEqual(hello.version, '0.4.0');
    assert.deepStrictEqual(featuresForHost('editor'), hello.features);
    assert.deepStrictEqual(featuresForHost('tab'), ['state', 'theme']);
  });

  test('verify items: change-event order, applyEdit with identical text, EOL normalization', async () => {
    const { document } = await open('v1\r\nv2\r\n');
    // (a) order of the change event vs the applyEdit promise
    const order: string[] = [];
    const sub = vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document === document && e.contentChanges.length > 0) {
        order.push('event');
      }
    });
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(0, 0, 0, 2), 'X');
    await vscode.workspace.applyEdit(edit);
    order.push('resolved');
    await quiet();
    sub.dispose();
    // (b) inserted "\n" in a CRLF document
    const insert = new vscode.WorkspaceEdit();
    insert.insert(document.uri, new vscode.Position(0, 1), '\nNEW');
    await vscode.workspace.applyEdit(insert);
    const normalized = document.getText();
    // (c) identical-text replacement on a clean document
    const clean = await open('same\n');
    const same = new vscode.WorkspaceEdit();
    same.replace(clean.document.uri, new vscode.Range(0, 0, 0, 4), 'same');
    await vscode.workspace.applyEdit(same);
    console.log(`VERIFY a=${order.join('>')} b=${JSON.stringify(normalized)} c.isDirty=${clean.document.isDirty}`);
    assert.ok(order.includes('event'));
  });
});
