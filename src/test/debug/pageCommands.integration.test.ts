import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardBridge } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { BRIDGE_METHODS, type BridgeServices } from '../../bridge/bridgeMethods';
import type { LivePage } from '../../debug/livePage';
import { PageCommandError } from '../../debug/pageCommandProtocol';
import { checkInPage, clickInPage, evalInPage, pressKeyInPage, selectInPage, snapshotPage, typeInPage, waitForInPage } from '../../debug/pageCommands';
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

async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof PageCommandError ? error.code : `other:${String(error)}`;
  }
  return 'none';
}

suite('Page commands integration (real webview)', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let pages: PageRegistry;
  let globalDir: string;
  let page: LivePage;

  suiteSetup(async () => {
    globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-pagecmd-'));
    registry = new BoardRegistry(fixtureEnvironment([path.join(FIXTURES, 'page-commands'), path.join(FIXTURES, 'basic')], globalDir), log);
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
                attach: (panel, entry, _host, livePage) => {
          const bridge = new BoardBridge(panel.webview, entry, BRIDGE_METHODS, services, log, {
            onError: livePage ? (info) => livePage.recordBridgeError(info) : undefined,
          });
          return { dispose: () => bridge.dispose() };
        },
      },
      false,
      undefined,
      pages,
    );
    const entry = entryNamed('Fixture Page Commands');
    await host.open(entry);
    page = await waitFor(() => pages.forBoard(entry.key)[0], 'the page');
    await waitFor(() => (page.loaded ? true : undefined), 'the page to load');
    await waitFor(async () => ((await snapshotPage(page)).text.includes('Arrived late') ? true : undefined), 'the late element');
  });

  suiteTeardown(async () => {
    host.dispose();
    pages.dispose();
    registry.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(globalDir, { recursive: true, force: true });
  });

  function entryNamed(name: string) {
    const entry = registry.list().find((candidate) => candidate.name === name);
    assert.ok(entry, `fixture ${name} not found`);
    return entry;
  }

  const refOf = (text: string, needle: string): string => {
    const line = text.split('\n').find((candidate) => candidate.includes(needle));
    const ref = line && /\[(e\d+)\]/.exec(line)?.[1];
    assert.ok(ref, `no ref on a line containing ${needle} in:\n${text}`);
    return ref;
  };
  const evalText = async (code: string): Promise<string> => (await evalInPage(page, code)).text;

  test('snapshot: visible elements with refs, hidden ones absent, password not printed', async () => {
    const { text, refs } = await snapshotPage(page);
    console.log(`SNAPSHOT\n${text}`);
    for (const needle of ['heading "Page Commands" level=1', 'button "Increment"', 'textbox "Name"', 'checkbox "I agree"', 'combobox "Color"', 'link "In page" [', 'href="#section"', 'link "External" [', 'href="https://example.invalid/"', 'button "Disabled one"', 'iframe', 'text "Arrived late"']) {
      assert.ok(text.includes(needle), `missing ${needle}`);
    }
    assert.ok(/button "Disabled one" \[e\d+\] disabled/.test(text));
    for (const hidden of ['hidden-attr', 'hidden-aria', 'hidden-display', 'hidden-visibility', 'hidden-zero', 'hidden-input']) {
      assert.ok(!text.includes(hidden), `${hidden} must be absent`);
    }
    assert.ok(!text.includes('hunter2'));
    assert.ok(text.includes('textbox "Password" ['));
    assert.ok(text.includes('div "Pointer target" ['), 'the pointer-cursor div gets a ref');
    assert.strictEqual(text.split('\n').filter((line) => /\[e\d+\]/.test(line)).length, refs);
  });

  test('click by ref and by selector; the pointer-cursor div handler fires', async () => {
    const { text } = await snapshotPage(page);
    assert.ok(!text.includes('- document'), 'the body wrapper is not printed');
    const result = await clickInPage(page, refOf(text, 'button "Increment"'));
    assert.strictEqual(result.target, '<button> "Increment"');
    assert.strictEqual(await evalText("document.getElementById('count').textContent"), '1');
    const bySelector = await clickInPage(page, '#inc');
    assert.strictEqual(bySelector.matches, 1);
    assert.strictEqual(await evalText("document.getElementById('count').textContent"), '2');
    await clickInPage(page, refOf((await snapshotPage(page)).text, 'div "Pointer target"'));
    assert.strictEqual(await evalText("document.getElementById('pcount').textContent"), '1');
  });

  test('type fills the input and fires input then change; submit runs the form handler; the value is not echoed', async () => {
    const before = await evalText("document.getElementById('events').textContent");
    const result = await typeInPage(page, '#name', 'Ada', { submit: true });
    assert.strictEqual(result.valueLength, 3);
    assert.ok(!JSON.stringify(result).includes('Ada'));
    assert.strictEqual(await evalText("document.getElementById('name').value"), 'Ada');
    assert.strictEqual(await evalText("document.getElementById('submitted').textContent"), 'Ada');
    const events = await evalText("document.getElementById('events').textContent");
    assert.ok(events.length > before.length && events.endsWith('input,change'), events);
    await typeInPage(page, '#name', '!', { clear: false });
    assert.strictEqual(await evalText("document.getElementById('name').value"), 'Ada!');
  });

  test('type on a select by label, on a checkbox is not-editable, click toggles the checkbox', async () => {
    await typeInPage(page, '#color', 'Green');
    assert.strictEqual(await evalText("document.getElementById('colorvalue').textContent"), 'g');
    assert.strictEqual(await errorCode(typeInPage(page, '#agree', 'x')), 'not-editable');
    await clickInPage(page, '#agree');
    assert.strictEqual(await evalText("document.getElementById('agree').checked"), 'true');
  });

  test('waitFor: text, selector, gone, and a timeout', async () => {
    assert.ok((await waitForInPage(page, { text: 'Arrived late' })).ok);
    assert.ok((await waitForInPage(page, { selector: '#late' })).ok);
    assert.ok((await waitForInPage(page, { selector: '#nodisplay', gone: true })).ok);
    await evalText("setTimeout(function () { document.getElementById('late').remove(); }, 200); 1");
    assert.ok((await waitForInPage(page, { selector: '#late', gone: true, timeoutMs: 5000 })).ok);
    const started = Date.now();
    assert.strictEqual(await errorCode(waitForInPage(page, { text: 'never appears', timeoutMs: 400 })), 'timeout');
    assert.ok(Date.now() - started < 3000);
  });

  test('errors: stale-ref, not-visible, disabled, not-found, invalid-selector, external-link', async () => {
    const first = await snapshotPage(page);
    const removable = refOf(first.text, 'button "Removable"');
    await snapshotPage(page); // replaces the table: the earlier refs are old
    assert.strictEqual(await errorCode(clickInPage(page, removable)), 'stale-ref');
    const second = await snapshotPage(page);
    const removable2 = refOf(second.text, 'button "Removable"');
    await evalText("document.getElementById('removable').remove(); 1");
    assert.strictEqual(await errorCode(clickInPage(page, removable2)), 'stale-ref');
    const third = await snapshotPage(page);
    assert.strictEqual(await errorCode(clickInPage(page, refOf(third.text, 'button "Disabled one"'))), 'disabled');
    assert.strictEqual(await errorCode(clickInPage(page, '#nodisplay')), 'not-visible');
    assert.strictEqual(await errorCode(clickInPage(page, '#zero')), 'not-visible');
    assert.strictEqual(await errorCode(clickInPage(page, '#missing')), 'not-found');
    assert.strictEqual(await errorCode(clickInPage(page, 'a!!b')), 'invalid-selector');
    assert.strictEqual(await errorCode(clickInPage(page, '#ext')), 'external-link');
    const inPage = await clickInPage(page, '#inpage');
    assert.strictEqual(inPage.ok, true);
    assert.strictEqual(await evalText('window.location.href.includes("example.invalid")'), 'false');
  });

  test('click options: right gives contextmenu, middle auxclick, clickCount 2 dblclick, modifiers on the events', async () => {
    const log = async (): Promise<string> => evalText('mouseLog.join("|")');
    const reset = async (): Promise<void> => void (await evalText('mouseLog.length = 0; 1'));
    await reset();
    await clickInPage(page, '#mouse', { button: 'right' });
    const right = await log();
    assert.ok(right.includes('contextmenu:2'), right);
    assert.ok(!right.split('|').some((entry) => entry.startsWith('click:')), `no click for a right click: ${right}`);
    await reset();
    await clickInPage(page, '#mouse', { button: 'middle' });
    const middle = await log();
    assert.ok(middle.includes('auxclick:1'), middle);
    assert.ok(!middle.split('|').some((entry) => entry.startsWith('click:')), middle);
    await reset();
    await clickInPage(page, '#mouse', { clickCount: 2 });
    const double = (await log()).split('|');
    assert.deepStrictEqual(double.filter((entry) => entry.startsWith('click:')), ['click:0:1:false', 'click:0:2:false']);
    assert.ok(double.includes('dblclick:0:2:false'), double.join('|'));
    await reset();
    await clickInPage(page, '#mouse', { modifiers: ['Control'] });
    const modified = (await log()).split('|');
    assert.deepStrictEqual(modified.filter((entry) => entry.startsWith('click:')), ['click:0:1:true']);
    console.log(`CLICK EVENT ORDER right=${right} middle=${middle} double=${double.join('|')} modified=${modified.join('|')}`);
  });

  test('a modified click still runs activation behaviour (checkbox toggle)', async () => {
    const before = await evalText("document.getElementById('agree').checked");
    await clickInPage(page, '#agree', { modifiers: ['Shift'] });
    const after = await evalText("document.getElementById('agree').checked");
    assert.notStrictEqual(after, before, 'a dispatched modified click toggles the checkbox');
  });

  test('pressKey: key fields and modifiers, Enter submits the form, Tab moves focus, unknown keys are refused', async () => {
    await evalText('keyLog.length = 0; 1');
    await pressKeyInPage(page, 'Control+a', { target: '#keys' });
    const keys = (await evalText('keyLog.join("|")')).split('|');
    assert.ok(keys.includes('keydown:Control:ControlLeft:17:true'), keys.join('|'));
    assert.ok(keys.includes('keydown:a:KeyA:65:true'), keys.join('|'));
    assert.ok(!keys.some((entry) => entry.startsWith('keypress')), 'Control+A has no keypress');
    assert.strictEqual(await evalText("document.activeElement.id"), 'keys');
    await typeInPage(page, '#name', 'Bob');
    const entered = await pressKeyInPage(page, 'Enter', { target: '#name' });
    assert.strictEqual(entered.target.startsWith('<input>'), true);
    assert.strictEqual(await evalText("document.getElementById('submitted').textContent"), 'Bob');
    const tabbed = await pressKeyInPage(page, 'Tab', { target: '#name' });
    assert.strictEqual(await evalText('document.activeElement.id'), 'send');
    assert.strictEqual(tabbed.focused, '<button> "Send"');
    await pressKeyInPage(page, 'Shift+Tab');
    assert.strictEqual(await evalText('document.activeElement.id'), 'name');
    assert.strictEqual(await errorCode(pressKeyInPage(page, 'Entr')), 'invalid-params');
  });

  test('select: multiple values, by label, and the error codes', async () => {
    const multi = await selectInPage(page, '#multi', ['1', 'Three']);
    assert.deepStrictEqual(multi.selected, ['1', '3']);
    assert.strictEqual(await evalText("document.getElementById('multivalue').textContent"), '1,3');
    const single = await selectInPage(page, '#color', 'Blue');
    assert.deepStrictEqual(single.selected, ['b']);
    assert.strictEqual(await evalText("document.getElementById('colorvalue').textContent"), 'b');
    assert.strictEqual(await errorCode(selectInPage(page, '#color', ['r', 'g'])), 'invalid-params');
    assert.strictEqual(await errorCode(selectInPage(page, '#color', 'Purple')), 'invalid-params');
    assert.strictEqual(await errorCode(selectInPage(page, '#inc', 'x')), 'not-selectable');
  });

  test('check and uncheck: native checkbox, a hidden input through its label, no-op, and the error codes', async () => {
    const checked = await checkInPage(page, '#fancy', true);
    assert.deepStrictEqual([checked.checked, checked.changed], [true, true]);
    assert.strictEqual(await evalText("document.getElementById('fancy').checked"), 'true');
    assert.strictEqual((await checkInPage(page, '#fancy', true)).changed, false);
    const unchecked = await checkInPage(page, '#fancy', false);
    assert.deepStrictEqual([unchecked.checked, unchecked.changed], [false, true]);
    assert.strictEqual(await evalText("document.getElementById('fancy').checked"), 'false');
    await checkInPage(page, '#agree', true);
    assert.strictEqual(await evalText("document.getElementById('agree').checked"), 'true');
    assert.strictEqual(await errorCode(checkInPage(page, '#color', true)), 'not-checkable');
  });

  test('waitFor states: detached, hidden, attached, visible and the textGone alias', async () => {
    assert.ok((await waitForInPage(page, { selector: '#nodisplay', state: 'attached' })).ok);
    assert.ok((await waitForInPage(page, { selector: '#nodisplay', state: 'hidden' })).ok);
    assert.ok((await waitForInPage(page, { selector: '#missing', state: 'detached' })).ok);
    assert.ok((await waitForInPage(page, { selector: '#inc', state: 'visible' })).ok);
    await evalText("setTimeout(function () { document.getElementById('soon').remove(); }, 200); 1");
    assert.ok((await waitForInPage(page, { selector: '#soon', state: 'detached', timeoutMs: 5000 })).ok);
    assert.strictEqual(await errorCode(waitForInPage(page, { selector: '#inc', state: 'hidden', timeout: 400 })), 'timeout');
    assert.ok((await waitForInPage(page, { textGone: 'text that is not there at all' })).ok);
  });

  test('eval: expression, statements, async, objects, large strings', async () => {
    assert.deepStrictEqual(await evalInPage(page, '1+1'), { type: 'number', text: '2', truncated: false });
    assert.strictEqual((await evalInPage(page, 'document.title')).text, 'Page Commands');
    assert.strictEqual((await evalInPage(page, 'const a = 20; const b = 22; return a + b')).text, '42');
    assert.strictEqual((await evalInPage(page, 'await sleep(50); return "waited"')).text, 'waited');
    const object = await evalInPage(page, 'const o = { a: 1, list: [1, 2] }; o.self = o; return o');
    assert.strictEqual(object.type, 'object');
    assert.ok(object.text.includes('[Circular]'), object.text);
    const big = await evalInPage(page, '"x".repeat(20000)');
    assert.strictEqual(big.truncated, true);
    assert.ok(big.text.length < 8100);
    assert.strictEqual((await evalInPage(page, 'document.getElementById("inc")')).type, 'element');
  });

  test('eval: errors with a stack, rejection, syntax error (no board console / error entry), timeout, page stays usable', async () => {
    const thrown = await evalInPage(page, 'null.boom').catch((error: unknown) => error);
    assert.ok(thrown instanceof PageCommandError && thrown.code === 'eval-error');
    assert.ok(thrown.message.includes('TypeError') && thrown.message.includes('at '), thrown.message);
    const rejected = await evalInPage(page, 'Promise.reject(new RangeError("nope"))').catch((error: unknown) => error);
    assert.ok(rejected instanceof PageCommandError && rejected.message.includes('RangeError: nope'));
    const seqBefore = page.read().nextSeq;
    assert.strictEqual(await errorCode(evalInPage(page, 'foo(')), 'eval-syntax');
    assert.strictEqual(await errorCode(evalInPage(page, 'var = ;')), 'eval-syntax');
    await new Promise((resolve) => setTimeout(resolve, 500));
    const noise = page.read({ sinceSeq: seqBefore }).entries;
    console.log(`SYNTAX-ERROR EVAL board entries: ${JSON.stringify(noise)}`);
    assert.deepStrictEqual(noise, [], 'a syntax-error eval leaves no board console or error entry');
    const started = Date.now();
    assert.strictEqual(await errorCode(evalInPage(page, 'await new Promise(function () {})', { timeoutMs: 500 })), 'timeout');
    assert.ok(Date.now() - started < 4000);
    assert.strictEqual((await evalInPage(page, '2*3')).text, '6', 'the page stays usable');
  });

  test('a board that replaces Promise, JSON.stringify, Array.isArray and document.querySelector does not break the commands', async () => {
    const before = await evalText('JSON.stringify === realStringify');
    assert.strictEqual(before, 'false', 'the fixture really replaced JSON.stringify');
    const usesBefore = (await evalText('Object.values(window.__uses).join(",")')).split(',');
    await snapshotPage(page);
    await clickInPage(page, '#inc');
    await typeInPage(page, '#name', 'x');
    await waitForInPage(page, { text: 'Page Commands' });
    await evalInPage(page, '({ list: ["a"], nested: { k: "v" } })');
    await clickInPage(page, '#inc');
    const usesAfter = (await evalText('Object.values(window.__uses).join(",")')).split(',');
    assert.deepStrictEqual(usesAfter, usesBefore, 'the commands never used the replaced globals (promise, stringify, isArray, querySelector, log)');
  });

  test('eval leaves no token on window and no CSP violation entry', async () => {
    assert.strictEqual(await evalText('Object.keys(window).filter(function (k) { return k.indexOf("__pb") === 0; }).length'), '0');
    assert.strictEqual(await evalText('Object.getOwnPropertyNames(window).filter(function (k) { return k.indexOf("__pb") === 0; }).length'), '0');
    assert.deepStrictEqual(page.read({ kinds: ['csp'] }).entries.filter((entry) => entry.text.includes('inline')), []);
  });

  test('after board.reload() a ref is no-snapshot; commands work on the new page', async () => {
    const { text } = await snapshotPage(page);
    const ref = refOf(text, 'button "Increment"');
    await host.reload(entryNamed('Fixture Page Commands').key);
    await waitFor(() => (page.loaded ? true : undefined), 'the reloaded page');
    // the first command on the new page, before any snapshot: a ref from the old load is no-snapshot
    const code = await waitFor(async () => {
      const result = await errorCode(clickInPage(page, ref));
      return result === 'no-snapshot' || result === 'none' || result === 'stale-ref' ? result : undefined;
    }, 'the new page to answer');
    assert.strictEqual(code, 'no-snapshot');
    assert.ok((await snapshotPage(page)).text.includes('button "Increment"'));
  });

  test('hidden page: snapshot, click, waitFor and eval still answer (record the layout behaviour)', async () => {
    await host.open(entryNamed('Fixture Basic')); // same group: the page-commands tab is hidden
    await waitFor(() => (page.visible ? undefined : true), 'the page-commands tab to be hidden');
    const snapshot = await snapshotPage(page);
    const header = snapshot.text.split('\n')[0];
    console.log(`HIDDEN PAGE snapshot header: ${header}`);
    const rect = await evalText('String(document.body.getBoundingClientRect().width) + "x" + String(document.body.getBoundingClientRect().height)');
    console.log(`HIDDEN PAGE body rect: ${rect}`);
    const visibleText = await evalText('document.body.innerText.length');
    console.log(`HIDDEN PAGE innerText length: ${visibleText}`);
    const clicked = await clickInPage(page, '#inc').catch((error: unknown) => (error instanceof PageCommandError ? `${error.code}: ${error.message}` : String(error)));
    console.log(`HIDDEN PAGE click: ${JSON.stringify(clicked)}`);
    const started = Date.now();
    const waited = await waitForInPage(page, { text: 'Page Commands', timeoutMs: 5000 }).catch((error: unknown) => String(error));
    console.log(`HIDDEN PAGE waitFor(existing text): ${JSON.stringify(waited)} in ${Date.now() - started} ms`);
    await evalText("setTimeout(function () { var p = document.createElement('p'); p.id = 'later'; p.textContent = 'Hidden later'; document.body.appendChild(p); }, 300); 1");
    const timed = Date.now();
    const later = await waitForInPage(page, { text: 'Hidden later', timeoutMs: 8000 }).catch((error: unknown) => String(error));
    console.log(`HIDDEN PAGE waitFor(late text): ${JSON.stringify(later)} in ${Date.now() - timed} ms`);
    assert.strictEqual((await evalInPage(page, '1+2')).text, '3');
    assert.ok(snapshot.text.includes('button "Increment"'));
  });
});
