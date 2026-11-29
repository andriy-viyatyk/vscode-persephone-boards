import * as assert from 'assert';
import { PageCommandError, parseClickArgs, parseTypeArgs } from '../../debug/pageCommandProtocol';
import { clickTarget, isExternalHref, typeInto } from '../../webview/pageActions';
import { RefTable } from '../../webview/pageTargets';
import { el, setup, type FakeEnv } from './fakeDom';

async function expectCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof PageCommandError ? error.code : `other:${String(error)}`;
  }
  return 'none';
}

/** Runs `action`, advancing the fake clock so the one-macrotask settle resolves. */
async function run<T>(env: FakeEnv, action: () => Promise<T>): Promise<T> {
  const promise = action();
  env.timers.advance(1);
  return promise;
}

const click = (env: FakeEnv, target: string, table = new RefTable()) => run(env, () => clickTarget(parseClickArgs({ target }), table, env));
const type = (env: FakeEnv, target: string, text: string, options: Record<string, unknown> = {}, table = new RefTable()) =>
  run(env, () => typeInto(parseTypeArgs({ target, text, ...options }), table, env));
const kinds = (env: FakeEnv) => env.events.map((event) => event.type);

suite('pageActions: click', () => {
  test('dispatches mousedown, mouseup, then the native click, after scroll and focus', async () => {
    const { env } = setup(el('button', { class: 'go' }, ['Go']));
    const result = await click(env, '.go');
    assert.deepStrictEqual(kinds(env), ['mousedown', 'mouseup', 'native-click']);
    assert.deepStrictEqual(env.calls, ['scroll:BUTTON', 'focus:BUTTON']);
    assert.deepStrictEqual(result, { ok: true, target: '<button> "Go"', matches: 1 });
  });

  test('by ref has no matches field; errors: stale-ref, not-visible, disabled, not-found', async () => {
    const button = el('button', {}, ['B']);
    const { env } = setup(button, el('button', { disabled: '' }, ['D']), el('button', { hidden: '' }, ['H']));
    const table = new RefTable();
    table.begin();
    table.issue(button);
    assert.deepStrictEqual(await click(env, 'e1', table), { ok: true, target: '<button> "B"' });
    button.isConnected = false;
    assert.strictEqual(await expectCode(click(env, 'e1', table)), 'stale-ref');
    table.begin();
    table.issue(env.body.childNodes[1]);
    assert.strictEqual(await expectCode(click(env, 'e2', table)), 'disabled');
    table.begin();
    table.issue(env.body.childNodes[2]);
    assert.strictEqual(await expectCode(click(env, 'e3', table)), 'not-visible');
    assert.strictEqual(await expectCode(click(env, '#missing')), 'not-found');
    assert.strictEqual(await expectCode(click(env, 'a!!b')), 'invalid-selector');
  });

  test('a click on (or inside) an external link is refused and dispatches nothing', async () => {
    const inner = el('span', { id: 'inner' }, ['label']);
    const { env } = setup(el('a', { href: 'https://example.com/x', id: 'ext' }, [inner]), el('a', { href: '#top', id: 'local' }, ['top']));
    assert.strictEqual(await expectCode(click(env, '#ext')), 'external-link');
    assert.strictEqual(await expectCode(click(env, '#inner')), 'external-link');
    assert.deepStrictEqual(env.events, []);
    await click(env, '#local');
    assert.deepStrictEqual(kinds(env), ['mousedown', 'mouseup', 'native-click']);
  });

  test('isExternalHref', () => {
    for (const href of ['http://a', 'https://a', 'mailto:x@y', 'javascript:void(0)', '//host/x', '/abs', '../up.html', 'a/../../b']) {
      assert.ok(isExternalHref(href), href);
    }
    for (const href of ['#x', '', 'docs.html', 'docs/a.html#x', './a.html', 'a..b/c']) {
      assert.ok(!isExternalHref(href), href);
    }
  });
});

suite('pageActions: type', () => {
  test('input: native setter, then input and change; clear is the default; the value is not echoed', async () => {
    const input = el('input', { type: 'text', id: 'i' }, [], { value: 'old' });
    const { env } = setup(input);
    const result = await type(env, '#i', 'secret value');
    assert.strictEqual(input.value, 'secret value');
    assert.ok(env.calls.includes('native-setter'));
    assert.deepStrictEqual(kinds(env), ['input', 'change']);
    assert.deepStrictEqual(env.events[0].init, { inputType: 'insertText', data: 'secret value' });
    assert.strictEqual(result.valueLength, 12);
    assert.ok(!JSON.stringify(result).includes('secret'));
  });

  test('clear: false appends', async () => {
    const input = el('input', { type: 'text', id: 'i' }, [], { value: 'ab' });
    const { env } = setup(input);
    const result = await type(env, '#i', 'cd', { clear: false });
    assert.strictEqual(input.value, 'abcd');
    assert.strictEqual(result.valueLength, 4);
  });

  test('textarea and contenteditable', async () => {
    const area = el('textarea', { id: 'a' }, [], { value: '' });
    const editable = el('div', { id: 'c', contenteditable: 'true' }, ['x']);
    const { env } = setup(area, editable);
    await type(env, '#a', 'hello');
    assert.strictEqual(area.value, 'hello');
    env.events.length = 0;
    await type(env, '#c', 'abc');
    assert.strictEqual(editable.textContent, 'abc');
    assert.deepStrictEqual(kinds(env), ['input']);
  });

  test('select: value first, then label; no match lists the options', async () => {
    const select = el('select', { id: 's' }, [], { value: 'a' });
    select.options = [el('option', { value: 'a' }, ['Alpha']), el('option', { value: 'b' }, ['Beta'])];
    const { env } = setup(select);
    await type(env, '#s', 'b');
    assert.strictEqual(select.value, 'b');
    await type(env, '#s', 'Alpha');
    assert.strictEqual(select.value, 'a');
    assert.deepStrictEqual(kinds(env).slice(-2), ['input', 'change']);
    try {
      await type(env, '#s', 'Gamma');
      assert.fail('expected an error');
    } catch (error) {
      assert.ok(error instanceof PageCommandError && error.code === 'invalid-params');
      assert.ok(error.message.includes('"Alpha"') && error.message.includes('"Beta"'));
    }
  });

  test('not-editable: checkbox says use click; a div; a readonly input', async () => {
    const { env } = setup(
      el('input', { type: 'checkbox', id: 'c' }),
      el('div', { id: 'd' }, ['x']),
      el('input', { type: 'text', id: 'r', readonly: '' }),
    );
    for (const id of ['#c', '#d', '#r']) {
      assert.strictEqual(await expectCode(type(env, id, 'x')), 'not-editable');
    }
    try {
      await type(env, '#c', 'x');
    } catch (error) {
      assert.ok((error as Error).message.includes('use click'));
    }
  });

  test('submit: key sequence, then requestSubmit only when keydown was not prevented and inside a form', async () => {
    const form = el('form', { id: 'f' });
    const input = el('input', { type: 'text', id: 'i' }, [], { value: '', form });
    const area = el('textarea', { id: 't' }, [], { value: '', form });
    const loose = el('input', { type: 'text', id: 'l' }, [], { value: '', form: null });
    const { env } = setup(input, area, loose);
    await type(env, '#i', 'go', { submit: true });
    assert.deepStrictEqual(kinds(env), ['input', 'change', 'keydown', 'keypress', 'keyup', 'requestSubmit']);
    assert.strictEqual(env.events[2].init?.key, 'Enter');
    env.events.length = 0;
    env.prevented.add('keydown');
    await type(env, '#i', 'go', { submit: true });
    assert.ok(!kinds(env).includes('requestSubmit'));
    env.events.length = 0;
    env.prevented.clear();
    await type(env, '#t', 'x', { submit: true });
    assert.ok(!kinds(env).includes('requestSubmit'), 'a textarea only gets the key events');
    env.events.length = 0;
    await type(env, '#l', 'x', { submit: true });
    assert.ok(!kinds(env).includes('requestSubmit'));
  });

  test('visibility and disabled apply to type as well', async () => {
    const hidden = el('input', { type: 'text', id: 'h', hidden: '' });
    const off = el('input', { type: 'text', id: 'o', disabled: '' });
    const { env } = setup(hidden, off);
    assert.strictEqual(await expectCode(type(env, '#h', 'x')), 'not-visible');
    assert.strictEqual(await expectCode(type(env, '#o', 'x')), 'disabled');
  });
});

suite('pageActions: click options', () => {
  const clickWith = (env: FakeEnv, options: Record<string, unknown>, target = '.go') => run(env, () => clickTarget(parseClickArgs({ target, ...options }), new RefTable(), env));

  test('right click: mousedown, mouseup, contextmenu with button 2 and no click', async () => {
    const { env } = setup(el('button', { class: 'go' }, ['Go']));
    await clickWith(env, { button: 'right' });
    assert.deepStrictEqual(kinds(env), ['mousedown', 'mouseup', 'contextmenu']);
    assert.deepStrictEqual(env.events.map((event) => [event.init?.button, event.init?.buttons]), [[2, 2], [2, 0], [2, 0]]);
  });

  test('middle click: auxclick with button 1 and no click', async () => {
    const { env } = setup(el('button', { class: 'go' }, ['Go']));
    await clickWith(env, { button: 'middle' });
    assert.deepStrictEqual(kinds(env), ['mousedown', 'mouseup', 'auxclick']);
    assert.strictEqual(env.events[2].init?.button, 1);
    assert.strictEqual(env.events[0].init?.buttons, 4);
  });

  test('clickCount 2: two sequences with detail 1 and 2, then dblclick with detail 2', async () => {
    const { env } = setup(el('button', { class: 'go' }, ['Go']));
    await clickWith(env, { clickCount: 2 });
    assert.deepStrictEqual(kinds(env), ['mousedown', 'mouseup', 'click', 'mousedown', 'mouseup', 'click', 'dblclick']);
    assert.deepStrictEqual(env.events.map((event) => event.init?.detail), [1, 1, 1, 2, 2, 2, 2]);
    env.events.length = 0;
    await clickWith(env, { clickCount: 3 });
    assert.strictEqual(kinds(env).filter((type) => type === 'click').length, 3);
    assert.strictEqual(env.events.at(-1)?.init?.detail, 3);
  });

  test('modifiers are on every event, and the click is a dispatched event (no native click)', async () => {
    const { env } = setup(el('button', { class: 'go' }, ['Go']));
    await clickWith(env, { modifiers: ['Control', 'Shift'] });
    assert.deepStrictEqual(kinds(env), ['mousedown', 'mouseup', 'click']);
    for (const event of env.events) {
      assert.strictEqual(event.init?.ctrlKey, true);
      assert.strictEqual(event.init?.shiftKey, true);
      assert.strictEqual(event.init?.altKey, false);
      assert.strictEqual(event.init?.metaKey, false);
    }
  });

  test('force skips not-visible and disabled; stale and external-link always apply', async () => {
    const hidden = el('button', { class: 'go', hidden: '' }, ['H']);
    const off = el('button', { class: 'off', disabled: '' }, ['D']);
    const link = el('a', { class: 'ext', href: 'https://example.invalid/' }, ['L']);
    const { env } = setup(hidden, off, link);
    assert.strictEqual(await expectCode(clickWith(env, {})), 'not-visible');
    assert.strictEqual((await clickWith(env, { force: true })).ok, true);
    assert.strictEqual((await clickWith(env, { force: true }, '.off')).ok, true);
    assert.strictEqual(await expectCode(clickWith(env, { force: true, button: 'right' }, '.ext')), 'external-link');
    hidden.isConnected = false;
    assert.strictEqual(await expectCode(clickWith(env, { force: true })), 'stale-ref');
  });

  test('no options is exactly the plain path', async () => {
    const { env } = setup(el('button', { class: 'go' }, ['Go']));
    await clickWith(env, {});
    assert.deepStrictEqual(kinds(env), ['mousedown', 'mouseup', 'native-click']);
  });
});
