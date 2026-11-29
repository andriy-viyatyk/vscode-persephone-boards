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
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { PERSEPHONE_CONTENT_EVENT, PERSEPHONE_METHODS } from '../../bridge/protocol';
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
const METHODS = PERSEPHONE_METHODS;

function boardEntry(extra: Record<string, unknown>): BoardEntry {
  return {
    key: '/boards/b',
    id: 'b',
    folder: { fsPath: '/boards/b' } as vscode.Uri,
    source: 'folders',
    status: 'ok',
    name: 'b',
    manifest: parseBoardManifest({ schemaVersion: 1, name: 'b', ...extra }),
    issues: [],
    hasEntryHtml: true,
  };
}
const contentHostEntry = boardEntry({ editorKind: 'content-host' });
const simpleEntry = boardEntry({});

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

  constructor(document: vscode.TextDocument | undefined, entry: BoardEntry = contentHostEntry) {
    this.attached = attachBoardBridge(
      { webview: this.webview as unknown as vscode.Webview },
      entry,
      document ? { kind: 'editor', uri: document.uri, document } : { kind: 'tab' },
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

suite('BoardDocumentSync integration (content host)', () => {
  let dir: string;
  let counter = 0;
  const panels: FakePanel[] = [];

  suiteSetup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-doc-'));
  });

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // temp folder: on Windows the editor's file watcher may still hold it
    }
  });

  teardown(() => {
    panels.splice(0).forEach((panel) => panel.dispose());
  });

  async function open(content: string): Promise<{ file: string; document: vscode.TextDocument }> {
    const file = path.join(dir, `doc${counter++}.txt`);
    fs.writeFileSync(file, content);
    return { file, document: await vscode.workspace.openTextDocument(vscode.Uri.file(file)) };
  }

  function panelFor(document: vscode.TextDocument, entry: BoardEntry = contentHostEntry): FakePanel {
    const panel = new FakePanel(document, entry);
    panels.push(panel);
    return panel;
  }

  const content = async (panel: FakePanel): Promise<string> => (await panel.ok(METHODS.hostContent)).content;

  const foreignReplaceAll = (document: vscode.TextDocument, text: string): Thenable<boolean> => {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), text);
    return vscode.workspace.applyEdit(edit);
  };

  test('setContent changes the text, dirties, and posts no content event to the same panel', async () => {
    const { document } = await open('base\nline2\n');
    const panel = panelFor(document);
    assert.strictEqual(await content(panel), 'base\nline2\n');
    await panel.ok(METHODS.hostSetContent, { content: 'base\nchanged\n' });
    assert.strictEqual(document.getText(), 'base\nchanged\n');
    assert.strictEqual(document.isDirty, true);
    await quiet();
    assert.deepStrictEqual(panel.of(PERSEPHONE_CONTENT_EVENT), []);
  });

  test('two panels on one document: the other gets the change, the author does not', async () => {
    const { document } = await open('a\n');
    const a = panelFor(document);
    const b = panelFor(document);
    await content(a);
    await content(b);
    await a.ok(METHODS.hostSetContent, { content: 'a\nb\n' });
    await waitFor(() => b.of(PERSEPHONE_CONTENT_EVENT).length > 0, 'change on B');
    assert.deepStrictEqual(b.of(PERSEPHONE_CONTENT_EVENT).map((c) => c.content), ['a\nb\n']);
    await quiet();
    assert.deepStrictEqual(a.of(PERSEPHONE_CONTENT_EVENT), []);
  });

  test('a foreign edit reaches every panel', async () => {
    const { document } = await open('one\n');
    const a = panelFor(document);
    const b = panelFor(document);
    await content(a);
    await content(b);
    assert.strictEqual(await foreignReplaceAll(document, 'two\n'), true);
    await waitFor(() => a.of(PERSEPHONE_CONTENT_EVENT).length > 0 && b.of(PERSEPHONE_CONTENT_EVENT).length > 0, 'both panels');
    for (const panel of [a, b]) {
      assert.deepStrictEqual(panel.of(PERSEPHONE_CONTENT_EVENT).map((c) => c.content), ['two\n']);
    }
  });

  test('undo and redo reach the board', async () => {
    const { document } = await open('base\n');
    const panel = panelFor(document);
    await content(panel);
    await vscode.window.showTextDocument(document);
    await panel.ok(METHODS.hostSetContent, { content: 'changed\n' });
    await vscode.commands.executeCommand('undo');
    await waitFor(() => panel.of(PERSEPHONE_CONTENT_EVENT).length === 1, 'undo change');
    assert.strictEqual(panel.of(PERSEPHONE_CONTENT_EVENT)[0].content, 'base\n');
    await vscode.commands.executeCommand('redo');
    await waitFor(() => panel.of(PERSEPHONE_CONTENT_EVENT).length === 2, 'redo change');
    assert.strictEqual(panel.of(PERSEPHONE_CONTENT_EVENT)[1].content, 'changed\n');
  });

  test('a no-op setContent (also LF vs CRLF variants) neither dirties nor bumps the version', async () => {
    const { document } = await open('a\nb\n');
    const panel = panelFor(document);
    const version = document.version;
    for (const text of ['a\nb\n', 'a\r\nb\r\n', 'a\rb\r']) {
      await panel.ok(METHODS.hostSetContent, { content: text });
    }
    assert.strictEqual(document.isDirty, false);
    assert.strictEqual(document.version, version);
  });

  test('CRLF document: raw text out (CRLF kept), the document EOL on write, minimal replace', async () => {
    const { document } = await open('l1\r\nl2\r\nl3\r\n');
    const panel = panelFor(document);
    assert.strictEqual(await content(panel), 'l1\r\nl2\r\nl3\r\n');
    await panel.ok(METHODS.hostSetContent, { content: 'l1\nXX\nl3\n' });
    assert.strictEqual(document.getText(), 'l1\r\nXX\r\nl3\r\n');
  });

  test('the content reply carries the language and the version', async () => {
    const { document } = await open('x\n');
    const panel = panelFor(document);
    assert.deepStrictEqual(await panel.ok(METHODS.hostContent), { content: 'x\n', language: document.languageId, version: document.version });
  });

  test('save writes the file and the document is clean again', async () => {
    const { file, document } = await open('x\n');
    const panel = panelFor(document);
    await panel.ok(METHODS.hostSetContent, { content: 'saved text\n' });
    await panel.ok(METHODS.hostSave);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'saved text\n');
    assert.strictEqual(document.isDirty, false);
  });

  test('races: a concurrent foreign edit is reported; concurrent setContents apply in order', async () => {
    const { document } = await open('base\n');
    const panel = panelFor(document);
    await content(panel);
    const own = panel.call(METHODS.hostSetContent, { content: 'own\n' });
    const foreign = foreignReplaceAll(document, 'foreign\n');
    const [ownReply] = await Promise.all([own, foreign]);
    // VS Code may refuse an edit computed against an older version: setContent swallows the failure (Persephone parity).
    assert.strictEqual(ownReply.error, undefined);
    await waitFor(() => panel.of(PERSEPHONE_CONTENT_EVENT).length > 0, 'a change event');
    await quiet();
    const last = panel.of(PERSEPHONE_CONTENT_EVENT).at(-1);
    const lf = (text: string): string => text.replace(/\r\n/g, '\n');
    assert.strictEqual(lf(last.content), lf(document.getText()));

    const first = panel.ok(METHODS.hostSetContent, { content: 'first\n' });
    const second = panel.ok(METHODS.hostSetContent, { content: 'second\n' });
    await Promise.all([first, second]);
    assert.strictEqual(document.getText(), 'second\n');
  });

  test('events of another document never reach the panel', async () => {
    const mine = await open('mine\n');
    const other = await open('other\n');
    const panel = panelFor(mine.document);
    await content(panel);
    await foreignReplaceAll(other.document, 'changed\n');
    await quiet();
    assert.deepStrictEqual(panel.events, []);
  });

  test('after dispose no events and later reads reject with internal', async () => {
    const { document } = await open('d\n');
    const posted: unknown[] = [];
    const sync = new BoardDocumentSync(document, { debounceMs: DEBOUNCE, onContent: (change) => posted.push(change) });
    await sync.readContent();
    sync.dispose();
    await foreignReplaceAll(document, 'e\n');
    await quiet();
    assert.deepStrictEqual(posted, []);
    await assert.rejects(sync.readContent(), (e: any) => e.code === 'internal' && /closed/.test(e.message));
  });

  test('gating: a tab and a simple editor have no content host; a content host has', async () => {
    const { document } = await open('g\n');
    const tab = new FakePanel(undefined, simpleEntry);
    panels.push(tab);
    assert.strictEqual((await tab.call(METHODS.hostContent)).error?.code, 'internal');
    assert.deepStrictEqual(await tab.ok('hello'), {});
    assert.strictEqual((await tab.ok(METHODS.init)).contentHost, false);
    const simple = panelFor(document, simpleEntry);
    const simpleInit = await simple.ok(METHODS.init);
    assert.strictEqual(simpleInit.contentHost, false);
    assert.strictEqual(typeof simpleInit.filePath, 'string');
    assert.strictEqual((await simple.call(METHODS.hostContent)).error?.code, 'internal');
    // A simple editor has no document sync at all: a foreign edit posts nothing.
    await foreignReplaceAll(document, 'h\n');
    await quiet();
    assert.deepStrictEqual(simple.events, []);
    const editor = panelFor(document);
    assert.strictEqual((await editor.ok(METHODS.init)).contentHost, true);
  });

  test('readContent is raw and the content event carries raw text, language and version', async () => {
    const { document } = await open('l1\r\nl2\r\n');
    const contents: any[] = [];
    const sync = new BoardDocumentSync(document, { debounceMs: DEBOUNCE, onContent: (change) => contents.push(change) });
    try {
      const initial = await sync.readContent();
      assert.deepStrictEqual(initial, { content: 'l1\r\nl2\r\n', language: document.languageId, version: document.version });

      // an own write is echo-suppressed on the content event too
      await sync.setText('l1\nown\n');
      await quiet();
      assert.strictEqual(contents.length, 0);

      // undo is reported, with the raw text of the document (CRLF)
      await vscode.window.showTextDocument(document);
      await vscode.commands.executeCommand('undo');
      await waitFor(() => contents.length > 0, 'content event after undo');
      assert.strictEqual(contents[0].content, 'l1\r\nl2\r\n');
      assert.strictEqual(contents[0].language, document.languageId);
      assert.strictEqual(contents[0].version, document.version);

      // an external edit is reported
      await foreignReplaceAll(document, 'ext\r\n');
      await waitFor(() => contents.length > 1, 'content event after an external edit');
      assert.strictEqual(contents[1].content, 'ext\r\n');
    } finally {
      sync.dispose();
    }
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
