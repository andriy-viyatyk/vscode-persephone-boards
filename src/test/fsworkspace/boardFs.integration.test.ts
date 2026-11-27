/* eslint-disable @typescript-eslint/no-explicit-any -- bridge replies are untyped JSON in this test */
// Real BoardBridge over a fake webview, real BoardFs / workspace.fs / realpath, a temp tree injected as the workspace
// through the `fsRoots` seam. Runs in the window that has a workspace folder (`workspace.findFiles` needs one).
import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import type { FsRoot } from '../../fs/boardPaths';
import { BoardFs } from '../../fs/boardFs';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { rootFromUri, type FsRootsProvider } from '../../fs/workspaceRoots';
import { FakeMemento } from '../helpers/fakeMemento';
import { MutableGrant } from '../helpers/fakeGrant';
import { makeLink } from '../helpers/links';
import { createFakeSettings } from '../helpers/fakeSettings';

const log = { info: () => undefined, warn: () => undefined };

interface Reply {
  result?: any;
  error?: { code: string; message: string };
}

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

  constructor(
    entry: BoardEntry,
    services: BridgeServices,
    roots: FsRootsProvider,
    host: Parameters<typeof attachBoardBridge>[2] = { kind: 'tab' },
    debounce = 60,
  ) {
    this.attached = attachBoardBridge({ webview: this.webview as unknown as vscode.Webview }, entry, host, services, log, {
      fsRoots: roots,
      fsWatchDebounceMs: debounce,
      documentDebounceMs: 10,
    });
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
    assert.ok(!reply.error, `${method} failed: ${JSON.stringify(reply.error)}`);
    return reply.result;
  }

  async err(method: string, params?: unknown): Promise<{ code: string; message: string }> {
    const reply = await this.call(method, params);
    assert.ok(reply.error, `${method} unexpectedly succeeded: ${JSON.stringify(reply.result)}`);
    return reply.error;
  }

  fsEvents(): any[] {
    return this.events.filter((event) => event.event === 'fs.change').map((event) => event.data);
  }

  dispose(): void {
    this.attached.dispose();
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(read: () => T | undefined, timeoutMs = 12000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = read();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error('timed out');
    }
    await sleep(50);
  }
}

const slash = (value: string) => value.replace(/\\/g, '/');
const sameFile = (a: string, b: string) => fs.realpathSync.native(a).toLowerCase() === fs.realpathSync.native(b).toLowerCase();

suite('BoardFs integration (temp tree as the workspace)', function () {
  this.timeout(60000);
  let tmp: string;
  let ws: string;
  let ws2: string;
  let outside: string;
  let boardDir: string;
  let entry: BoardEntry;
  let roots: FsRoot[];
  let grants: MutableGrant;
  const panels: FakePanel[] = [];
  let linksOut = true;
  let dangling = false;
  let boardLeak = false;

  const provider: FsRootsProvider = {
    boardRoot: (boardEntry) => rootFromUri('board', boardEntry.folder),
    workspaceRoots: () => roots,
  };
  const services = (): BridgeServices => ({
    state: new BoardStateStore(new FakeMemento()),
    settings: createFakeSettings(), themeKind: () => 'dark',
    permissions: grants.permissions,
  });
  const open = (host?: Parameters<typeof attachBoardBridge>[2], debounce?: number): FakePanel => {
    const panel = new FakePanel(entry, services(), provider, host, debounce);
    panels.push(panel);
    return panel;
  };
  const folderRoot = (name: string, dir: string): FsRoot => rootFromUri(name, vscode.Uri.file(dir));
  const w = (file: string, content: string | Uint8Array) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };

  suiteSetup(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-fs-')));
    ws = path.join(tmp, 'ws');
    ws2 = path.join(tmp, 'ws2');
    outside = path.join(tmp, 'outside');
    boardDir = path.join(tmp, 'boards', 'fs');
    fs.cpSync(path.resolve(__dirname, '../../../test-fixtures/boards/fs'), boardDir, { recursive: true });
    w(path.join(ws, 'doc/tasks/US-1-a/README.md'), '# a');
    w(path.join(ws, 'doc/epics/E-1.md'), '# e');
    w(path.join(ws, 'doc/active-work.md'), '# work\n');
    w(path.join(ws, 'crlf.txt'), 'a\r\nb\r\n');
    w(path.join(ws, 'bom.txt'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('hi')]));
    w(path.join(ws, 'utf16.txt'), Buffer.from('﻿hi', 'utf16le'));
    w(path.join(ws, 'bad.txt'), Buffer.from([0x61, 0xc3, 0x28]));
    w(path.join(ws, 'big.txt'), Buffer.alloc(9 * 1024 * 1024, 0x61));
    w(path.join(ws, 'sub/real.txt'), 'real');
    w(path.join(ws, '.git/config'), '[core]');
    w(path.join(ws, '.vscode/settings.json'), '{}');
    w(path.join(ws, '.claude/settings.json'), '{}');
    fs.mkdirSync(path.join(ws, 'many'));
    for (let i = 0; i < 10001; i++) {
      fs.writeFileSync(path.join(ws, 'many', `f${i}`), '');
    }
    w(path.join(ws2, 'lib.txt'), 'lib');
    w(path.join(outside, 'secret.txt'), 'secret');
    linksOut = makeLink(outside, path.join(ws, 'outlink'), 'dir');
    makeLink(path.join(ws, 'doc'), path.join(ws, 'inlink'), 'dir');
    dangling = makeLink(path.join(tmp, 'nowhere'), path.join(ws, 'dangling'), 'dir');
    boardLeak = makeLink(outside, path.join(boardDir, 'leak'), 'dir');
    entry = {
      key: boardDir,
      id: 'test/fs',
      folder: vscode.Uri.file(boardDir),
      source: 'folders',
      status: 'ok',
      name: 'Fixture Fs',
      manifest: parseBoardManifest({ schemaVersion: 1, name: 'Fixture Fs', permissions: { fileSystem: 'workspace', fileSystemWrite: true } }),
      issues: [],
      hasEntryHtml: true,
    };
  });

  suiteTeardown(() => {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  });

  setup(() => {
    roots = [folderRoot('ws', ws)];
    grants = new MutableGrant('workspace', true);
  });

  teardown(() => {
    for (const panel of panels.splice(0)) {
      panel.dispose();
    }
  });

  test('info reports scope, write ability, multiRoot and folder names', async () => {
    const panel = open();
    assert.deepStrictEqual(await panel.ok('fs.info'), { scope: 'workspace', canWrite: true, multiRoot: false, folders: ['ws'] });
    grants.set('board');
    assert.deepStrictEqual(await panel.ok('fs.info'), { scope: 'board', canWrite: false, multiRoot: false, folders: [] });
  });

  test('stat and readDirectory: shapes, ordinal order, missing and wrong type', async () => {
    const panel = open();
    const file = await panel.ok('fs.stat', { path: 'doc/active-work.md' });
    assert.strictEqual(file.found, true);
    assert.deepStrictEqual({ ...file.stat, mtime: typeof file.stat.mtime }, { type: 'file', size: 7, mtime: 'number' });
    assert.strictEqual((await panel.ok('fs.stat', { path: 'doc' })).stat.type, 'directory');
    assert.strictEqual((await panel.ok('fs.stat', { path: '' })).stat.type, 'directory');
    assert.deepStrictEqual(await panel.ok('fs.stat', { path: 'nope/missing.txt' }), { found: false });
    const entries = (await panel.ok('fs.readDirectory', { path: 'doc' })).entries;
    assert.deepStrictEqual(entries, [
      { name: 'active-work.md', type: 'file' },
      { name: 'epics', type: 'directory' },
      { name: 'tasks', type: 'directory' },
    ]);
    assert.strictEqual((await panel.err('fs.readDirectory', { path: 'nope' })).code, 'not-found');
    assert.strictEqual((await panel.err('fs.readDirectory', { path: 'doc/active-work.md' })).code, 'wrong-type');
    assert.strictEqual((await panel.err('fs.readDirectory', { path: 'many' })).code, 'limit-exceeded');
    const root = (await panel.ok('fs.readDirectory', { path: '.' })).entries as { name: string; symlink?: boolean }[];
    if (linksOut) {
      assert.strictEqual(root.find((item) => item.name === 'outlink')?.symlink, true);
    }
  });

  test('readText: BOM stripped, CRLF kept, not-text, size caps, wrong type, missing', async () => {
    const panel = open();
    assert.strictEqual((await panel.ok('fs.readText', { path: 'bom.txt' })).text, 'hi');
    assert.strictEqual((await panel.ok('fs.readText', { path: 'crlf.txt' })).text, 'a\r\nb\r\n');
    assert.strictEqual((await panel.err('fs.readText', { path: 'utf16.txt' })).code, 'not-text');
    assert.strictEqual((await panel.err('fs.readText', { path: 'bad.txt' })).code, 'not-text');
    assert.strictEqual((await panel.err('fs.readText', { path: 'big.txt' })).code, 'limit-exceeded');
    assert.strictEqual((await panel.err('fs.readText', { path: 'crlf.txt', maxBytes: 2 })).code, 'limit-exceeded');
    assert.strictEqual((await panel.ok('fs.readText', { path: 'crlf.txt', maxBytes: 6 })).text, 'a\r\nb\r\n');
    assert.strictEqual((await panel.err('fs.readText', { path: 'doc' })).code, 'wrong-type');
    const missing = await panel.err('fs.readText', { path: 'doc/none.md' });
    assert.strictEqual(missing.code, 'not-found');
    assert.ok(!missing.message.includes(tmp), 'no absolute path in the message');
  });

  test('writeText: new file, overwrite, BOM kept, parents, wrong type, caps, surrogates', async () => {
    const panel = open();
    assert.deepStrictEqual(await panel.ok('fs.writeText', { path: 'out/new.txt', text: 'x', createParents: true }), { size: 1 });
    assert.strictEqual(fs.readFileSync(path.join(ws, 'out/new.txt'), 'utf8'), 'x');
    assert.deepStrictEqual(await panel.ok('fs.writeText', { path: 'out/new.txt', text: 'héllo\r\n' }), { size: 8 });
    assert.strictEqual(fs.readFileSync(path.join(ws, 'out/new.txt'), 'utf8'), 'héllo\r\n');
    await panel.ok('fs.writeText', { path: 'bom.txt', text: 'yo' });
    assert.deepStrictEqual([...fs.readFileSync(path.join(ws, 'bom.txt'))], [0xef, 0xbb, 0xbf, 0x79, 0x6f]);
    assert.strictEqual((await panel.err('fs.writeText', { path: 'nodir/x.txt', text: 'x' })).code, 'not-found');
    assert.ok(!fs.existsSync(path.join(ws, 'nodir')));
    assert.strictEqual((await panel.err('fs.writeText', { path: 'doc', text: 'x' })).code, 'wrong-type');
    assert.strictEqual((await panel.err('fs.writeText', { path: 'doc/active-work.md/child.txt', text: 'x' })).code, 'wrong-type');
    assert.strictEqual((await panel.err('fs.writeText', { path: 'huge.txt', text: 'a'.repeat(9 * 1024 * 1024) })).code, 'limit-exceeded');
    assert.strictEqual((await panel.err('fs.writeText', { path: 'sur.txt', text: 'a\ud800' })).code, 'invalid-params');
    assert.ok(!fs.existsSync(path.join(ws, 'huge.txt')) && !fs.existsSync(path.join(ws, 'sur.txt')));
  });

  test('concurrent writes of one file are serialised (the last request wins, nothing interleaves)', async () => {
    const panel = open();
    const texts = ['a'.repeat(50000), 'b'.repeat(10), 'c'.repeat(30000)];
    await Promise.all(texts.map((text) => panel.ok('fs.writeText', { path: 'race.txt', text })));
    assert.strictEqual(fs.readFileSync(path.join(ws, 'race.txt'), 'utf8'), texts[2]);
  });

  test('protected paths and a missing write grant refuse the write and write nothing', async () => {
    const panel = open();
    for (const target of ['.git/x', '.git/config', '.vscode/x', '.claude/x', 'board-manifest.json', 'sub/board-manifest.json', 'a/.boards/b']) {
      assert.strictEqual((await panel.err('fs.writeText', { path: target, text: 'x', createParents: true })).code, 'permission-denied', target);
    }
    assert.strictEqual(fs.readFileSync(path.join(ws, '.git/config'), 'utf8'), '[core]');
    assert.ok(!fs.existsSync(path.join(ws, 'board-manifest.json')) && !fs.existsSync(path.join(ws, 'a')));
    // reads of protected paths are fine
    assert.strictEqual((await panel.ok('fs.readText', { path: '.git/config' })).text, '[core]');
    grants.set('workspace', false);
    assert.strictEqual((await panel.err('fs.writeText', { path: 'nowrite.txt', text: 'x' })).code, 'permission-denied');
    assert.ok(!fs.existsSync(path.join(ws, 'nowrite.txt')));
  });

  test('scope: ".." escapes, absolute paths, scope full, board scope', async () => {
    const panel = open();
    for (const target of ['../x', 'a/../../x', '..']) {
      assert.strictEqual((await panel.err('fs.readText', { path: target })).code, 'permission-denied', target);
    }
    const secret = slash(path.join(outside, 'secret.txt'));
    const denied = await panel.err('fs.readText', { path: secret });
    assert.strictEqual(denied.code, 'permission-denied');
    assert.ok(!denied.message.includes(secret));
    assert.strictEqual((await panel.err('fs.readText', { path: 'a\\b' })).code, 'invalid-params');
    grants.set('full');
    assert.strictEqual((await panel.ok('fs.readText', { path: secret })).text, 'secret');
    assert.strictEqual((await panel.ok('fs.stat', { path: slash(outside) })).stat.type, 'directory');
    assert.strictEqual((await panel.ok('fs.readText', { path: 'crlf.txt' })).text, 'a\r\nb\r\n');
    grants.set('board', false);
    assert.ok((await panel.ok('fs.readText', { path: 'index.html' })).text.includes('boardApi'));
    assert.strictEqual((await panel.err('fs.readText', { path: 'crlf.txt' })).code, 'not-found');
    assert.strictEqual((await panel.err('fs.readText', { path: slash(path.join(ws, 'crlf.txt')) })).code, 'permission-denied');
    assert.strictEqual((await panel.err('fs.writeText', { path: 'x', text: 'x' })).code, 'permission-denied');
  });

  test('no workspace folder: relative paths are not-found, board scope still works', async () => {
    roots = [];
    const panel = open();
    assert.strictEqual((await panel.err('fs.readText', { path: 'a.txt' })).code, 'not-found');
    assert.strictEqual((await panel.err('fs.findFiles', { pattern: '*' })).code, 'not-found');
    assert.deepStrictEqual(await panel.ok('fs.info'), { scope: 'workspace', canWrite: true, multiRoot: false, folders: [] });
    grants.set('board');
    assert.strictEqual((await panel.ok('fs.stat', { path: 'index.html' })).found, true);
  });

  test('multi-root: the folder name is the first segment; unknown and duplicate names are refused; results round-trip', async () => {
    roots = [folderRoot('app', ws), folderRoot('lib', ws2)];
    const panel = open();
    assert.deepStrictEqual(await panel.ok('fs.info'), { scope: 'workspace', canWrite: true, multiRoot: true, folders: ['app', 'lib'] });
    assert.strictEqual((await panel.ok('fs.readText', { path: 'lib/lib.txt' })).text, 'lib');
    assert.strictEqual((await panel.ok('fs.readText', { path: 'app/crlf.txt' })).text, 'a\r\nb\r\n');
    const unknown = await panel.err('fs.readText', { path: 'doc/active-work.md' });
    assert.strictEqual(unknown.code, 'invalid-params');
    assert.ok(unknown.message.includes('app, lib'));
    const found = await panel.ok('fs.findFiles', { pattern: '**/*.txt', exclude: [] });
    assert.ok(found.files.includes('lib/lib.txt') && found.files.includes('app/sub/real.txt'));
    for (const file of ['lib/lib.txt', 'app/sub/real.txt']) {
      assert.ok((await panel.ok('fs.readText', { path: file })).text.length > 0);
    }
    const scoped = await panel.ok('fs.findFiles', { pattern: 'epics/*.md', base: 'app/doc' });
    assert.deepStrictEqual(scoped.files, ['app/doc/epics/E-1.md']);
    assert.strictEqual((await panel.err('fs.watch', { pattern: '*.md' })).code, 'invalid-params');
    roots = [folderRoot('dup', ws), folderRoot('dup', ws2)];
    assert.match((await panel.err('fs.readText', { path: 'dup/lib.txt' })).message, /ambiguous/);
  });

  test('symbolic links that leave the scope are refused for read, stat, write and find', async function () {
    if (!linksOut) {
      this.skip();
    }
    const panel = open();
    assert.strictEqual((await panel.err('fs.readText', { path: 'outlink/secret.txt' })).code, 'permission-denied');
    assert.strictEqual((await panel.err('fs.stat', { path: 'outlink' })).code, 'permission-denied');
    assert.strictEqual((await panel.err('fs.readDirectory', { path: 'outlink' })).code, 'permission-denied');
    assert.strictEqual((await panel.err('fs.writeText', { path: 'outlink/new.txt', text: 'x' })).code, 'permission-denied');
    assert.ok(!fs.existsSync(path.join(outside, 'new.txt')));
    const found = await panel.ok('fs.findFiles', { pattern: '**/*.txt', exclude: [] });
    assert.ok(found.files.includes('sub/real.txt'));
    assert.ok(!found.files.some((file: string) => file.startsWith('outlink/')), JSON.stringify(found.files));
    // a link whose target is inside the scope is fine
    assert.strictEqual((await panel.ok('fs.readText', { path: 'inlink/active-work.md' })).text, '# work\n');
    // and scope full reaches through
    grants.set('full');
    assert.strictEqual((await panel.ok('fs.readText', { path: 'outlink/secret.txt' })).text, 'secret');
  });

  test('a link inside a board folder that points out is refused for scope board', async function () {
    if (!boardLeak) {
      this.skip();
    }
    grants.set('board');
    const panel = open();
    assert.strictEqual((await panel.err('fs.readText', { path: 'leak/secret.txt' })).code, 'permission-denied');
    assert.strictEqual((await panel.ok('fs.stat', { path: 'index.html' })).found, true);
  });

  test('a dangling link refuses a write', async function () {
    if (!dangling) {
      this.skip();
    }
    const panel = open();
    assert.strictEqual((await panel.err('fs.writeText', { path: 'dangling/x.txt', text: 'x' })).code, 'permission-denied');
    assert.ok(!fs.existsSync(path.join(tmp, 'nowhere')));
  });

  test('findFiles: Tasks-board patterns, base, maxResults and truncated, exclude variants, round trip', async () => {
    const panel = open();
    assert.deepStrictEqual((await panel.ok('fs.findFiles', { pattern: 'tasks/*/README.md', base: 'doc' })).files, ['doc/tasks/US-1-a/README.md']);
    assert.deepStrictEqual((await panel.ok('fs.findFiles', { pattern: 'epics/*.md', base: 'doc' })).files, ['doc/epics/E-1.md']);
    // VS Code follows the in-scope link `inlink -> doc`, so its copies are listed too
    const all = await panel.ok('fs.findFiles', { pattern: '**/*.md', exclude: ['inlink/**'] });
    assert.deepStrictEqual(all, { files: ['doc/active-work.md', 'doc/epics/E-1.md', 'doc/tasks/US-1-a/README.md'], truncated: false });
    const limited = await panel.ok('fs.findFiles', { pattern: '**/*.md', maxResults: 2 });
    assert.strictEqual(limited.files.length, 2);
    assert.strictEqual(limited.truncated, true);
    const excluded = await panel.ok('fs.findFiles', { pattern: '**/*.md', exclude: ['**/epics/**', '**/tasks/**', 'inlink/**'] });
    assert.deepStrictEqual(excluded.files, ['doc/active-work.md']);
    // default files.exclude hides .git; an empty exclude list shows it
    assert.deepStrictEqual((await panel.ok('fs.findFiles', { pattern: '**/config' })).files, []);
    assert.deepStrictEqual((await panel.ok('fs.findFiles', { pattern: '**/config', exclude: [] })).files, ['.git/config']);
    for (const file of all.files) {
      assert.ok((await panel.ok('fs.readText', { path: file })).text.length > 0);
    }
    assert.strictEqual((await panel.err('fs.findFiles', { pattern: '*.md', base: 'nope' })).code, 'not-found');
    assert.strictEqual((await panel.err('fs.findFiles', { pattern: '*.md', base: 'crlf.txt' })).code, 'wrong-type');
    assert.strictEqual((await panel.err('fs.findFiles', { pattern: '*.md', base: '../x' })).code, 'permission-denied');
  });

  test('findFiles in an absolute base outside every workspace folder (scope full) and the board folder (scope board)', async () => {
    grants.set('full');
    const panel = open();
    const found = await panel.ok('fs.findFiles', { pattern: '*.txt', base: slash(outside) });
    assert.deepStrictEqual(found.files, [`${slash(outside)}/secret.txt`]);
    assert.strictEqual((await panel.ok('fs.readText', { path: found.files[0] })).text, 'secret');
    grants.set('board');
    assert.deepStrictEqual((await panel.ok('fs.findFiles', { pattern: '*.html' })).files, ['index.html']);
  });

  // A new watcher needs a moment before the disk watcher reports
const watcherSettle = () => sleep(1500);

const nextBatch = async (panel: FakePanel, from = 0) => until(() => panel.fsEvents()[from]);

  test('watch: create, change, delete arrive as one batched event with board paths; unsubscribe stops events', async () => {
    const panel = open();
    fs.mkdirSync(path.join(ws, 'watched'), { recursive: true });
    const { watchId } = await panel.ok('fs.watch', { pattern: '*.txt', base: 'watched' });
    await watcherSettle();
    const file = path.join(ws, 'watched', 'a.txt');
    fs.writeFileSync(file, '1');
    const created = await nextBatch(panel);
    assert.strictEqual(created.watchId, watchId);
    assert.strictEqual(created.overflow, false);
    assert.deepStrictEqual(created.changes.map((change: any) => change.path), ['watched/a.txt']);
    assert.ok(['created', 'changed'].includes(created.changes[0].kind));
    const seen = panel.fsEvents().length;
    fs.rmSync(file);
    const deleted = await until(() => panel.fsEvents().slice(seen).find((batch) => batch.changes.some((change: any) => change.kind === 'deleted')));
    assert.deepStrictEqual(deleted.changes, [{ path: 'watched/a.txt', kind: 'deleted' }]);
    await panel.ok('fs.unwatch', { watchId });
    await panel.ok('fs.unwatch', { watchId });
    const after = panel.fsEvents().length;
    fs.writeFileSync(path.join(ws, 'watched', 'b.txt'), '2');
    await sleep(1500);
    assert.strictEqual(panel.fsEvents().length, after);
  });


  test('watch: a burst of files is merged into batches of board paths (overflow itself is covered by the batcher test)', async () => {
    // VS Code's disk watcher coalesces and drops part of a 300-file burst, so a real overflow cannot be forced here.
    const panel = open(undefined, 800);
    fs.mkdirSync(path.join(ws, 'burst'), { recursive: true });
    await panel.ok('fs.watch', { pattern: '*.dat', base: 'burst' });
    await watcherSettle();
    for (let i = 0; i < 300; i++) {
      fs.writeFileSync(path.join(ws, 'burst', `f${i}.dat`), 'x');
    }
    const first = await nextBatch(panel);
    await sleep(1500);
    for (const batch of panel.fsEvents()) {
      assert.ok(batch.changes.length > 0 && batch.changes.length <= 200);
      assert.ok(batch.changes.every((change: any) => /^burst\/f\d+\.dat$/.test(change.path)));
    }
    assert.ok(first.changes.length > 1, 'events of the burst share a batch');
  });

  test('watch: panels are isolated; a page reload (hello) drops the watchers; a revoked grant stops delivery', async () => {
    const a = open();
    const b = open();
    fs.mkdirSync(path.join(ws, 'iso'), { recursive: true });
    await a.ok('fs.watch', { pattern: '*.txt', base: 'iso' });
    await watcherSettle();
    fs.writeFileSync(path.join(ws, 'iso', '1.txt'), '1');
    await nextBatch(a);
    assert.strictEqual(b.fsEvents().length, 0);

    await a.ok('hello', {});
    const afterReload = a.fsEvents().length;
    fs.writeFileSync(path.join(ws, 'iso', '2.txt'), '2');
    await sleep(1500);
    assert.strictEqual(a.fsEvents().length, afterReload, 'watchers died with the page');

    await a.ok('fs.watch', { pattern: '*.txt', base: 'iso' });
    await watcherSettle();
    grants.set(false);
    fs.writeFileSync(path.join(ws, 'iso', '3.txt'), '3');
    await sleep(1500);
    assert.strictEqual(a.fsEvents().length, afterReload, 'no delivery after the grant was revoked');
    grants.set('workspace', true);
    fs.writeFileSync(path.join(ws, 'iso', '4.txt'), '4');
    await sleep(1500);
    assert.strictEqual(a.fsEvents().length, afterReload, 'the registry was torn down by the revoked grant');
  });

  test('watch: at most 16 per panel; disposing the panel stops everything', async () => {
    const panel = open();
    fs.mkdirSync(path.join(ws, 'cap'), { recursive: true });
    for (let i = 0; i < 16; i++) {
      await panel.ok('fs.watch', { pattern: `${i}.txt`, base: 'cap' });
    }
    await watcherSettle();
    assert.strictEqual((await panel.err('fs.watch', { pattern: 'x.txt', base: 'cap' })).code, 'limit-exceeded');
    fs.writeFileSync(path.join(ws, 'cap', '0.txt'), 'x');
    await nextBatch(panel);
    panel.dispose();
    const count = panel.fsEvents().length;
    fs.writeFileSync(path.join(ws, 'cap', '1.txt'), 'x');
    await sleep(1200);
    assert.strictEqual(panel.fsEvents().length, count);
  });

  test('watch needs a base in multi-root and the base must be a folder', async () => {
    const panel = open();
    assert.strictEqual((await panel.err('fs.watch', { pattern: '*', base: 'crlf.txt' })).code, 'wrong-type');
    assert.strictEqual((await panel.err('fs.watch', { pattern: '*', base: 'missing' })).code, 'not-found');
    assert.strictEqual((await panel.err('fs.watch', { pattern: '*', base: '../..' })).code, 'permission-denied');
  });

  test('document.info().path: single root, multi-root prefix, outside every folder, untitled', async () => {
    const file = path.join(ws, 'doc', 'active-work.md');
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const panel = open({ kind: 'editor', document });
    assert.strictEqual((await panel.ok('document.info')).path, 'doc/active-work.md');
    roots = [folderRoot('app', ws), folderRoot('lib', ws2)];
    assert.strictEqual((await panel.ok('document.info')).path, 'app/doc/active-work.md');
    roots = [folderRoot('lib', ws2)];
    assert.ok(!('path' in (await panel.ok('document.info'))));
    roots = [];
    assert.ok(!('path' in (await panel.ok('document.info'))));
    const untitled = await vscode.workspace.openTextDocument({ content: 'x' });
    roots = [folderRoot('ws', ws)];
    const untitledPanel = open({ kind: 'editor', document: untitled });
    assert.ok(!('path' in (await untitledPanel.ok('document.info'))));
    // the path feeds straight into fs
    assert.strictEqual((await panel.ok('fs.readText', { path: (await panel.ok('document.info')).path })).text, '# work\n');
  });

  test('openInEditor: shows the file in a text editor; a findFiles result is accepted; refusals map to codes', async () => {
    const panel = open();
    const found = (await panel.ok('fs.findFiles', { pattern: 'tasks/*/README.md', base: 'doc' })).files[0];
    await panel.ok('fs.openInEditor', { path: found, beside: false, preview: false });
    assert.strictEqual(sameFile(vscode.window.activeTextEditor!.document.uri.fsPath, path.join(ws, 'doc/tasks/US-1-a/README.md')), true);
    await panel.ok('fs.openInEditor', { path: 'doc/active-work.md', beside: true });
    assert.strictEqual(sameFile(vscode.window.activeTextEditor!.document.uri.fsPath, path.join(ws, 'doc/active-work.md')), true);
    assert.strictEqual((await panel.err('fs.openInEditor', { path: 'nope/missing.txt' })).code, 'not-found');
    assert.strictEqual((await panel.err('fs.openInEditor', { path: 'doc' })).code, 'wrong-type');
    assert.strictEqual((await panel.err('fs.openInEditor', { path: '../x' })).code, 'permission-denied');
    assert.strictEqual((await panel.err('fs.openInEditor', { path: 'x', beside: 'yes' })).code, 'invalid-params');
    if (linksOut) {
      assert.strictEqual((await panel.err('fs.openInEditor', { path: 'outlink/secret.txt' })).code, 'permission-denied');
    }
    grants.set('board');
    assert.ok(await panel.err('fs.openInEditor', { path: 'doc/active-work.md' }));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(1000);
  });

  test('BoardFs.openInEditor maps beside and preview to the show call', async () => {
    const shown: { uri: vscode.Uri; options: vscode.TextDocumentShowOptions }[] = [];
    const boardFs = new BoardFs({
      entry,
      roots: provider,
      post: () => undefined,
      isAllowed: () => true,
      log,
      show: async (uri, options) => void shown.push({ uri, options }),
    });
    const access = { scope: 'workspace' as const, canWrite: false };
    await boardFs.openInEditor(access, 'doc/active-work.md', { beside: true, preview: true });
    await boardFs.openInEditor(access, 'doc/active-work.md', { beside: false, preview: false });
    assert.deepStrictEqual(
      shown.map((item) => [item.options.viewColumn, item.options.preview]),
      [[vscode.ViewColumn.Beside, true], [vscode.ViewColumn.Active, false]],
    );
    assert.strictEqual(shown.length, 2);
    await assert.rejects(() => boardFs.openInEditor(access, 'doc', { beside: false, preview: false }), /not a file/);
    await assert.rejects(() => boardFs.openInEditor(access, 'nope.txt', { beside: false, preview: false }), /does not exist/);
    assert.strictEqual(shown.length, 2);
    boardFs.dispose();
  });
});
