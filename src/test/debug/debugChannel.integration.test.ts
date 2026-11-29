import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createPersephoneHostMethods } from '../../bridge/persephoneHostMethods';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardBridge } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { BRIDGE_METHODS, type BridgeServices } from '../../bridge/bridgeMethods';
import type { HostEntry } from '../../debug/debugBuffer';
import { DebugRequestError } from '../../debug/debugRequests';
import type { LivePage } from '../../debug/livePage';
import { PageRegistry } from '../../debug/pageRegistry';
import { BoardHost } from '../../host/boardHost';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { createTestPermissions } from '../helpers/testPermissions';

const FIXTURES = path.resolve(__dirname, '../../../test-fixtures/boards');
const log = { info: () => undefined, warn: () => undefined };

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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

suite('Debug channel integration (real webview)', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let pages: PageRegistry;
  let globalDir: string;

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-debug-'));
    registry = new BoardRegistry(fixtureEnvironment([path.join(FIXTURES, 'debug'), path.join(FIXTURES, 'debug-spam')], globalDir), log);
    await registry.refresh();
    pages = new PageRegistry();
    const services: BridgeServices = {
      state: new BoardStateStore(new FakeMemento()),
      settings: createFakeSettings(),
      themeKind: () => 'dark',
      permissions: createTestPermissions().service,
    };
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    host = new BoardHost(
      registry,
      extension.extensionUri,
      log,
      {
                attach: (panel, entry, _host, page) => {
          const bridge = new BoardBridge(panel.webview, entry, [...BRIDGE_METHODS, ...createPersephoneHostMethods({ hostedFilePath: () => undefined, contentHost: undefined, visible: () => true, busy: () => false })], services, log, {
            onError: page ? (info) => page.recordBridgeError(info) : undefined,
          });
          return { dispose: () => bridge.dispose() };
        },
      },
      false,
      undefined,
      pages,
    );
  });

  suiteTeardown(async () => {
    host.dispose();
    pages.dispose();
    registry.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(globalDir, { recursive: true, force: true });
  });

  const entryNamed = (name: string) => {
    const entry = registry.list().find((candidate) => candidate.name === name);
    assert.ok(entry, `fixture ${name} not found`);
    return entry;
  };
  const pageOf = (name: string): LivePage | undefined => pages.forBoard(entryNamed(name).key)[0];
  const find = (entries: readonly HostEntry[], predicate: (entry: HostEntry) => boolean) => entries.find(predicate);

  test('a board that logs, throws, rejects and loads blocked resources shows all of it in page.read()', async () => {
    await host.open(entryNamed('Fixture Debug'));
    const page = await waitFor(() => pageOf('Fixture Debug'), 'the debug page');
    const entries = await waitFor(() => {
      const read = page.read().entries;
      const wanted = ['level-error', 'inline-boom', 'rejected-on-purpose', 'Blocked by', 'missing.png', 'unknown-method'];
      return wanted.every((needle) => read.some((entry) => entry.text.includes(needle))) &&
        read.some((entry) => entry.kind === 'error' && (entry.text.includes('external-boom') || entry.text.startsWith('Script error.')))
        ? read
        : undefined;
    }, 'all the debug entries');

    for (const level of ['debug', 'log', 'info', 'warn', 'error'] as const) {
      const entry = find(entries, (candidate) => candidate.kind === 'console' && candidate.text === `level-${level}`);
      assert.ok(entry, `console level ${level}`);
      assert.strictEqual(entry.level, level);
    }
    assert.strictEqual(find(entries, (entry) => entry.text.startsWith('cyclic '))?.text, 'cyclic { name: "loop", n: 1, self: [Circular] }');
    assert.strictEqual(find(entries, (entry) => entry.text.startsWith('element '))?.text, 'element <div id="probe" class="a b">');
    assert.ok(find(entries, (entry) => entry.text.startsWith('error-value Error: boom-value'))?.text.includes('boom-value'));

    const inline = find(entries, (entry) => entry.kind === 'error' && entry.text.includes('inline-boom'));
    assert.ok(inline && inline.level === 'error' && inline.stack, 'inline error with a stack');
    assert.ok(find(entries, (entry) => entry.kind === 'rejection' && entry.text.includes('rejected-on-purpose')));
    const csp = find(entries, (entry) => entry.kind === 'csp');
    assert.ok(csp && csp.level === 'error' && csp.text.startsWith('Blocked by script-src') && csp.text.includes('example.invalid/x.js'), csp?.text);
    assert.ok(!find(entries, (entry) => entry.kind === 'resource' && entry.text.includes('example.invalid')), 'no duplicate resource entry for the blocked script');
    const missing = find(entries, (entry) => entry.kind === 'resource');
    assert.ok(missing && missing.level === 'error' && missing.text.includes('missing.png'), missing?.text);
    const bridge = find(entries, (entry) => entry.kind === 'bridge');
    assert.ok(bridge?.text.startsWith('persephone persephone.var.get: unknown-method: '), bridge?.text);
    assert.strictEqual(bridge?.level, 'error');

    // Concern 1: what the browser does with an exception thrown in an external script file.
    const external = find(entries, (entry) => entry.kind === 'error' && (entry.text.includes('external-boom') || entry.text.startsWith('Script error.')));
    console.log(`CONCERN1 external script error entry: ${JSON.stringify(external)}`);

    // Capture started before the bridge hello: `early` is the first console entry and no hello failure precedes it.
    const consoleEntries = entries.filter((entry) => entry.kind === 'console');
    assert.strictEqual(consoleEntries[0].text, 'early');
    assert.ok(!entries.some((entry) => entry.text.includes('hello failed')));

    assert.strictEqual(page.loaded, true);
    assert.strictEqual(page.kind, 'tab');
    const pong = (await page.request('ping')) as { load: string; readyState: string; visibility: string };
    assert.ok(pong.load.length > 0);
    assert.ok(['loading', 'interactive', 'complete'].includes(pong.readyState));
  });

  test('read filters by minLevel, sinceSeq, kinds and limit on a live page', async () => {
    const page = await waitFor(() => pageOf('Fixture Debug'), 'the debug page');
    const all = page.read();
    assert.ok(all.entries.length > 10);
    assert.ok(page.read({ minLevel: 'warn' }).entries.every((entry) => entry.level === 'warn' || entry.level === 'error'));
    assert.ok(page.read({ kinds: ['csp'] }).entries.every((entry) => entry.kind === 'csp'));
    assert.strictEqual(page.read({ limit: 3 }).entries.length, 3);
    assert.strictEqual(page.read({ sinceSeq: all.nextSeq }).entries.length, 0);
  });

  test('a host reload leaves exactly one marker, no old entries, reloads === 1, and nextSeq keeps counting', async () => {
    const page = await waitFor(() => pageOf('Fixture Debug'), 'the debug page');
    const before = page.read();
    await host.reload(entryNamed('Fixture Debug').key);
    const after = await waitFor(() => {
      const read = page.read();
      return read.loaded && read.entries.some((entry) => entry.text === 'level-error') ? read : undefined;
    }, 'the reloaded page');
    const markers = after.entries.filter((entry) => entry.kind === 'marker');
    assert.strictEqual(markers.length, 1);
    assert.strictEqual(markers[0].text, 'page reloaded');
    assert.strictEqual(after.reloads, 1);
    assert.ok(after.entries.every((entry) => entry.seq >= markers[0].seq), 'nothing from before the marker');
    assert.ok(after.entries[0].seq >= before.nextSeq, 'seq continues across the reload');
    assert.strictEqual(after.entries.filter((entry) => entry.text === 'early').length, 1);
  });

  test('a hidden page still answers ping; a flooding page cannot grow the buffer past 500 and the host stays responsive', async () => {
    const debugPage = await waitFor(() => pageOf('Fixture Debug'), 'the debug page');
    await host.open(entryNamed('Fixture Debug Spam')); // opens in the same group: the debug tab is hidden
    const spam = await waitFor(() => pageOf('Fixture Debug Spam'), 'the spam page');
    await waitFor(() => (debugPage.visible ? undefined : true), 'the first tab to be hidden');
    assert.ok(await debugPage.request('ping', undefined, 5000), 'a hidden page answers');

    await waitFor(() => {
      const read = spam.read();
      return read.suppressed > 0 || read.dropped > 0 ? read : undefined;
    }, 'the rate limit to engage');
    await sleep(1500);
    const read = spam.read();
    assert.ok(read.entries.length <= 500, `buffer held ${read.entries.length}`);
    assert.ok(read.suppressed > 0 || read.dropped > 0);
    assert.ok(await spam.request('ping', undefined, 5000), 'the host and the page still answer');
    assert.strictEqual(pages.list().length, 2);
  });

  test('closing a panel removes its page and rejects a pending request with page-closed', async () => {
    const page = await waitFor(() => pageOf('Fixture Debug'), 'the debug page');
    const pending = page.request('ping', undefined, 5000);
    const outcome = pending.then(
      () => 'resolved',
      (error: unknown) => (error instanceof DebugRequestError ? error.code : 'other'),
    );
    host.get(entryNamed('Fixture Debug').key)?.dispose();
    const code = await outcome;
    assert.strictEqual(code, 'page-closed');
    assert.strictEqual(pageOf('Fixture Debug'), undefined);
    assert.strictEqual(pages.wasClosed(page.id), true);
    host.get(entryNamed('Fixture Debug Spam').key)?.dispose();
    assert.strictEqual(pages.list().length, 0);
  });
});
