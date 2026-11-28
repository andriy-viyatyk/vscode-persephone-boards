// The host halves of the file and opening members of `window.persephone`, driven with a hand-made context over fakes.
import * as assert from 'assert';
import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';
import type { BridgeMethod, BridgeServices } from '../../bridge/bridgeMethods';
import { createPersephoneFileMethods, type PersephoneFilePorts } from '../../bridge/persephoneFileMethods';
import { createPersephoneOpenMethods, type ContentOpenerPort, type LinkOpenerPort } from '../../bridge/persephoneOpenMethods';
import { PERSEPHONE_METHODS } from '../../bridge/protocol';
import { FolderCursorStore } from '../../files/folderCursors';
import { FolderLister } from '../../files/folderListing';
import { PathWatchHub } from '../../files/pathWatchHub';
import type { EffectiveGrant } from '../../permissions/effectiveGrant';
import { fakeGrant } from '../helpers/fakeGrant';
import { makeBoardEntry } from '../helpers/testPermissions';
import { makeFixture, type Fixture } from '../files/fsHarness';

function invoke(methods: readonly BridgeMethod[], name: string, params: unknown, grant: EffectiveGrant): Promise<unknown> {
  const method = methods.find((candidate) => candidate.name === name);
  assert.ok(method, name);
  return new Promise((resolve) => resolve(method.handler({ entry: makeBoardEntry('a/b'), params, services: {} as BridgeServices, grant })));
}

async function failure(promise: Promise<unknown>): Promise<{ message: string; boardCode?: string }> {
  try {
    await promise;
  } catch (error: unknown) {
    return error as { message: string; boardCode?: string };
  }
  throw new Error('expected a failure');
}

suite('persephone file methods', () => {
  let fx: Fixture;
  let calls: string[];
  let prompts: unknown[];
  let remembered: Array<[string, string]>;
  let answer: boolean;
  let store: boolean;
  let methods: BridgeMethod[];
  setup(() => {
    fx = makeFixture('board');
    calls = [];
    prompts = [];
    remembered = [];
    answer = true;
    store = true;
    const ports: PersephoneFilePorts = {
      access: fx.access,
      lister: new FolderLister(fx.access, new FolderCursorStore()),
      watches: () =>
        new PathWatchHub({ access: fx.access, grant: () => fx.grant.value, source: { watch: () => ({ dispose: () => undefined }) }, timers: { set: () => 0, clear: () => undefined }, platform: process.platform, post: () => undefined }),
      dialogs: {
        openFile: async () => (calls.push('openFile'), [nodePath.join(fx.outside, 'picked.txt')]),
        saveFile: async () => (calls.push('saveFile'), nodePath.join(fx.outside, 'saved.txt')),
        openFolder: async () => (calls.push('openFolder'), undefined),
      },
      prompt: { ask: async (request) => (prompts.push(request), answer) },
      trash: { trash: async () => undefined },
      rememberPath: async (kind, path) => (remembered.push([kind, path]), store),
      boardName: 'Board',
      boardFolder: fx.board,
      platform: process.platform,
    };
    methods = createPersephoneFileMethods(ports);
  });
  teardown(() => fx.cleanup());
  const grant = (): EffectiveGrant => fx.grant.value;

  test('no method declares requires', () => {
    assert.strictEqual(methods.length, 12);
    assert.ok(methods.every((method) => method.requires === undefined));
  });

  test('failures reach the caller coded or plain', async () => {
    const coded = await failure(invoke(methods, PERSEPHONE_METHODS.readFile, { path: 'missing.txt' }, grant()));
    assert.strictEqual(coded.boardCode, 'ENOENT');
    nodeFs.writeFileSync(nodePath.join(fx.board, 'a.txt'), 'a');
    const plain = await failure(invoke(methods, PERSEPHONE_METHODS.readFile, { path: 'a.txt', encoding: 'nope' }, grant()));
    assert.strictEqual(plain.boardCode, undefined);
  });

  test('read, write, list, getFileAccess through the wire shapes', async () => {
    await invoke(methods, PERSEPHONE_METHODS.writeFile, { path: 'w.txt', data: 'hi' }, grant());
    assert.deepStrictEqual(await invoke(methods, PERSEPHONE_METHODS.readFile, { path: 'w.txt' }, grant()), { text: 'hi' });
    assert.deepStrictEqual(await invoke(methods, PERSEPHONE_METHODS.readFile, { path: 'w.txt', encoding: 'base64' }, grant()), { base64: 'aGk=' });
    const page = (await invoke(methods, PERSEPHONE_METHODS.listFolder, { path: '.', options: {} }, grant())) as { entries: unknown[] };
    assert.strictEqual(page.entries.length, 1);
    assert.deepStrictEqual(await invoke(methods, PERSEPHONE_METHODS.getFileAccess, { path: 'w.txt' }, grant()), { read: true, write: true });
  });

  test('dialogs are denied under false before any port call; success records picks; cancel records nothing', async () => {
    fx.setGrant(false);
    for (const name of [PERSEPHONE_METHODS.openFileDialog, PERSEPHONE_METHODS.saveFileDialog, PERSEPHONE_METHODS.openFolderDialog]) {
      const denied = await failure(invoke(methods, name, { params: {} }, grant()));
      assert.deepStrictEqual([denied.boardCode, denied.message], ['permission-denied', 'permission-denied: "fileSystem" is not enabled in board-manifest.json']);
    }
    assert.deepStrictEqual(calls, []);
    fx.setGrant('board');
    const picked = nodePath.join(fx.outside, 'picked.txt');
    assert.deepStrictEqual(await invoke(methods, PERSEPHONE_METHODS.openFileDialog, { params: {} }, grant()), { paths: [picked] });
    assert.ok(fx.picks.hasFile(picked));
    assert.deepStrictEqual(await invoke(methods, PERSEPHONE_METHODS.saveFileDialog, { params: {} }, grant()), { path: nodePath.join(fx.outside, 'saved.txt') });
    assert.deepStrictEqual(await invoke(methods, PERSEPHONE_METHODS.openFolderDialog, { params: {} }, grant()), { paths: undefined });
    assert.ok(!fx.picks.hasFolder(fx.outside));
  });

  test('remember: argument check, not picked, allowed, cancelled, store refusing', async () => {
    const notString = await failure(invoke(methods, PERSEPHONE_METHODS.rememberFolder, { path: 5 }, grant()));
    assert.deepStrictEqual([notString.boardCode, notString.message], ['invalid-argument', 'A folder path is required.']);
    assert.strictEqual((await failure(invoke(methods, PERSEPHONE_METHODS.rememberFile, { path: 5 }, grant()))).message, 'A file path is required.');
    const notPicked = await failure(invoke(methods, PERSEPHONE_METHODS.rememberFolder, { path: fx.outside }, grant()));
    assert.deepStrictEqual([notPicked.boardCode, notPicked.message], ['permission-denied', 'Only a folder picked by this board can be remembered.']);
    fx.picks.addFolder(fx.outside);
    answer = false;
    assert.deepStrictEqual(await invoke(methods, PERSEPHONE_METHODS.rememberFolder, { path: fx.outside }, grant()), { remembered: false });
    assert.deepStrictEqual(remembered, []);
    answer = true;
    assert.deepStrictEqual(await invoke(methods, PERSEPHONE_METHODS.rememberFolder, { path: fx.outside }, grant()), { remembered: true });
    assert.deepStrictEqual(remembered, [['folder', fx.outside]]);
    assert.strictEqual(prompts.length, 2);
    store = false;
    const refused = await failure(invoke(methods, PERSEPHONE_METHODS.rememberFolder, { path: fx.outside }, grant()));
    assert.strictEqual(refused.boardCode, 'permission-denied');
    fx.setGrant('full');
    assert.deepStrictEqual(await invoke(methods, PERSEPHONE_METHODS.rememberFolder, { path: fx.outside }, grant()), { remembered: true });
  });
});

suite('persephone open methods', () => {
  let opened: string[];
  let methods: BridgeMethod[];
  setup(() => {
    opened = [];
    const link: LinkOpenerPort = {
      openPath: async (path, options) => void opened.push(`path ${path} ${options.revealLine ?? ''}`),
      openPng: async () => void opened.push('png'),
      openExternal: async (url) => void opened.push(`external ${url}`),
      openInBrowser: async (url) => void opened.push(`browser ${url}`),
    };
    const content: ContentOpenerPort = { open: async (request) => (opened.push(`content ${request.editor} ${request.title}`), 'untitled:Doc') };
    methods = createPersephoneOpenMethods({ link, content });
  });

  test('no method declares requires', () => {
    assert.ok(methods.every((method) => method.requires === undefined));
  });

  test('files open without any permission; external targets read openExternal live', async () => {
    const none = fakeGrant(false);
    await invoke(methods, PERSEPHONE_METHODS.openRawLink, { href: '/abs/a.md', options: { revealLine: 4 } }, none);
    await invoke(methods, PERSEPHONE_METHODS.openRawLink, { href: 'https://example.com' }, none);
    await invoke(methods, PERSEPHONE_METHODS.openRawLink, { href: 'https://example.com/ext' }, fakeGrant(false, false, false, true));
    await invoke(methods, PERSEPHONE_METHODS.openRawLink, { href: 'data:image/png;base64,AAAA' }, none);
    assert.deepStrictEqual(opened, ['path /abs/a.md 4', 'browser https://example.com', 'external https://example.com/ext', 'png']);
    const mail = await failure(invoke(methods, PERSEPHONE_METHODS.openRawLink, { href: 'mailto:a@b.c' }, none));
    assert.deepStrictEqual([mail.boardCode, mail.message], ['permission-denied', 'permission-denied: "openExternal" is not enabled in board-manifest.json']);
    assert.strictEqual((await failure(invoke(methods, PERSEPHONE_METHODS.openRawLink, { href: 'ftp://x/y' }, none))).boardCode, undefined);
  });

  test('openContent validates and returns the page id', async () => {
    assert.deepStrictEqual(await invoke(methods, PERSEPHONE_METHODS.openContent, { options: { editor: 'md-view', title: 'Doc', content: '# x' } }, fakeGrant(false)), { pageId: 'untitled:Doc' });
    const bad = await failure(invoke(methods, PERSEPHONE_METHODS.openContent, { options: { editor: '' } }, fakeGrant(false)));
    assert.deepStrictEqual([bad.boardCode, bad.message], [undefined, 'openContent() requires an "editor" id, e.g. { editor: "md-view" }.']);
  });
});
