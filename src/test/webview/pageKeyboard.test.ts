import * as assert from 'assert';
import { PageCommandError, parsePressKeyArgs } from '../../debug/pageCommandProtocol';
import { pressKeyOn, tabStops } from '../../webview/pageKeyboard';
import { RefTable } from '../../webview/pageTargets';
import { el, setup, type FakeEnv, type FakeNode } from './fakeDom';

async function expectCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof PageCommandError ? error.code : `other:${String(error)}`;
  }
  return 'none';
}

const press = async (env: FakeEnv, key: string, target?: string, table = new RefTable()) => {
  const promise = pressKeyOn(parsePressKeyArgs({ key, ...(target ? { target } : {}) }), table, env);
  env.timers.advance(1);
  return promise;
};
const kinds = (env: FakeEnv) => env.events.map((event) => event.type);
const keyTypes = (env: FakeEnv) => env.events.map((event) => `${event.type}:${event.init?.key ?? ''}`);

suite('pageKeyboard: pressKey', () => {
  test('a plain key: keydown, keypress for printable, keyup, on the active element; fields from the key table', async () => {
    const input = el('input', { type: 'text', id: 'i' }, [], { value: '' });
    const { env } = setup(input);
    env.active = input;
    const result = await press(env, 'a');
    assert.deepStrictEqual(kinds(env), ['keydown', 'keypress', 'keyup']);
    assert.ok(env.events.every((event) => event.node === input));
    assert.deepStrictEqual(
      [env.events[0].init?.key, env.events[0].init?.code, env.events[0].init?.keyCode, env.events[0].init?.shiftKey],
      ['a', 'KeyA', 65, false],
    );
    assert.strictEqual(env.events[1].init?.keyCode, 97);
    assert.deepStrictEqual(result, { ok: true, key: 'a', target: '<input>' });
  });

  test('the receiver is body when nothing is focused', async () => {
    const { env, body } = setup(el('p', {}, ['x']));
    await press(env, 'Escape');
    assert.ok(env.events.every((event) => event.node === body));
    assert.deepStrictEqual(kinds(env), ['keydown', 'keyup'], 'Escape is not printable: no keypress');
  });

  test('a chord holds the modifiers around the key, in order, and Control+A has no keypress', async () => {
    const { env } = setup(el('p'));
    await press(env, 'Control+Shift+a');
    assert.deepStrictEqual(keyTypes(env), ['keydown:Control', 'keydown:Shift', 'keydown:A', 'keyup:A', 'keyup:Shift', 'keyup:Control']);
    assert.strictEqual(env.events[0].init?.ctrlKey, true);
    assert.strictEqual(env.events[0].init?.shiftKey, false);
    assert.strictEqual(env.events[2].init?.shiftKey, true);
    assert.strictEqual(env.events[4].init?.ctrlKey, true);
    assert.strictEqual(env.events[5].init?.ctrlKey, false);
    env.events.length = 0;
    await press(env, 'Shift+a');
    assert.ok(kinds(env).includes('keypress'), 'Shift+a is a printable character');
  });

  test('an unknown key or modifier is refused before any event', async () => {
    const { env } = setup(el('p'));
    assert.strictEqual(await expectCode(press(env, 'Entr')), 'invalid-params');
    assert.strictEqual(await expectCode(press(env, 'Controll+A')), 'invalid-params');
    assert.strictEqual(env.events.length, 0);
  });

  test('target: resolved, checked like click, scrolled to and focused (not clicked)', async () => {
    const input = el('input', { type: 'text', class: 'in' }, [], { value: '' });
    const off = el('input', { type: 'text', class: 'off', disabled: '' });
    const { env } = setup(input, off);
    const result = await press(env, 'x', '.in');
    assert.deepStrictEqual(env.calls.slice(0, 2), ['scroll:INPUT', 'focus:INPUT']);
    assert.ok(!kinds(env).includes('mousedown') && !kinds(env).includes('native-click'));
    assert.deepStrictEqual(result, { ok: true, key: 'x', target: '<input>', matches: 1 });
    assert.strictEqual(await expectCode(press(env, 'x', '.off')), 'disabled');
    assert.strictEqual(await expectCode(press(env, 'x', '.missing')), 'not-found');
  });

  test('a prevented keydown gives no default action', async () => {
    const form = el('form');
    const input = el('input', { type: 'text' }, [], { form });
    const { env } = setup(input);
    env.active = input;
    env.prevented.add('keydown');
    await press(env, 'Enter');
    assert.ok(!kinds(env).includes('requestSubmit'));
  });

  test('Enter: submits a form from a text input; nothing without a form, in a textarea or contenteditable', async () => {
    const form = el('form');
    const input = el('input', { type: 'text' }, [], { form });
    const loose = el('input', { type: 'text' }, [], { form: null });
    const area = el('textarea', {}, [], { form });
    const editable = el('div', { contenteditable: 'true' }, ['x']);
    const { env } = setup(input, loose, area, editable);
    env.active = input;
    await press(env, 'Enter');
    assert.deepStrictEqual(kinds(env), ['keydown', 'keypress', 'keyup', 'requestSubmit']);
    assert.strictEqual(env.events[3].node, form);
    for (const other of [loose, area, editable]) {
      env.events.length = 0;
      env.active = other;
      await press(env, 'Enter');
      assert.deepStrictEqual(kinds(env), ['keydown', 'keypress', 'keyup'], other.tagName);
    }
  });

  test('Enter activates a button and a link; an external link is refused; Space activates button, checkbox and radio after keyup', async () => {
    const button = el('button', {}, ['B']);
    const link = el('a', { href: '#x' }, ['L']);
    const external = el('a', { href: 'https://example.invalid/' }, ['E']);
    const checkbox = el('input', { type: 'checkbox' });
    const { env } = setup(button, link, external, checkbox);
    for (const node of [button, link]) {
      env.events.length = 0;
      env.active = node;
      await press(env, 'Enter');
      assert.strictEqual(kinds(env).at(-1), 'native-click', node.tagName);
    }
    env.active = external;
    assert.strictEqual(await expectCode(press(env, 'Enter')), 'external-link');
    env.events.length = 0;
    env.active = checkbox;
    await press(env, 'Enter');
    assert.ok(!kinds(env).includes('native-click'), 'Enter does not toggle a checkbox');
    await press(env, ' ');
    assert.deepStrictEqual(kinds(env).slice(-3), ['keypress', 'keyup', 'native-click']);
    env.events.length = 0;
    env.active = button;
    env.prevented.add('keyup');
    await press(env, 'Space');
    assert.ok(!kinds(env).includes('native-click'), 'a prevented keyup cancels the Space activation');
  });

  test('Control+Enter and Shift+Enter are not activations', async () => {
    const button = el('button', {}, ['B']);
    const { env } = setup(button);
    env.active = button;
    await press(env, 'Control+Enter');
    await press(env, 'Shift+Enter');
    assert.ok(!kinds(env).includes('native-click'));
  });
});

suite('pageKeyboard: Tab order', () => {
  const names = (nodes: FakeNode[]) => nodes.map((node) => node.attrs.id);

  test('document order; positive tabindex first; -1, disabled, hidden, hidden input and inert are skipped; contenteditable counts', () => {
    const a = el('button', { id: 'a' }, ['a']);
    const b = el('button', { id: 'b', tabindex: '2' }, ['b']);
    const c = el('div', { id: 'c', tabindex: '1' }, ['c']);
    const skip1 = el('button', { id: 's1', tabindex: '-1' }, ['s']);
    const skip2 = el('button', { id: 's2', disabled: '' }, ['s']);
    const skip3 = el('button', { id: 's3', hidden: '' }, ['s']);
    const skip4 = el('input', { id: 's4', type: 'hidden' });
    const skip5 = el('button', { id: 's5', inert: '' }, ['s']);
    const d = el('div', { id: 'd', contenteditable: 'true' }, ['d']);
    const e = el('a', { id: 'e', href: '#' }, ['e']);
    const plain = el('div', { id: 'plain' }, ['no tabindex']);
    const { env } = setup(a, b, c, skip1, skip2, skip3, skip4, skip5, d, e, plain);
    assert.deepStrictEqual(names(tabStops(env) as FakeNode[]), ['c', 'b', 'a', 'd', 'e']);
  });

  test('a radio group is one stop: the checked one, else the first', () => {
    const form = el('form');
    const r1 = el('input', { id: 'r1', type: 'radio', name: 'g' }, [], { form });
    const r2 = el('input', { id: 'r2', type: 'radio', name: 'g' }, [], { form, checked: true });
    const r3 = el('input', { id: 'r3', type: 'radio', name: 'g' }, [], { form });
    const q1 = el('input', { id: 'q1', type: 'radio', name: 'h' }, [], { form });
    const q2 = el('input', { id: 'q2', type: 'radio', name: 'h' }, [], { form });
    const { env } = setup(r1, r2, r3, q1, q2);
    assert.deepStrictEqual(names(tabStops(env) as FakeNode[]), ['r2', 'q1']);
  });

  test('Tab and Shift+Tab move focus, wrap around, and report the new focus', async () => {
    const a = el('button', { id: 'a' }, ['A']);
    const b = el('button', { id: 'b' }, ['B']);
    const { env } = setup(a, b);
    env.active = a;
    let result = await press(env, 'Tab');
    assert.strictEqual(env.active, b);
    assert.strictEqual(result.focused, '<button> "B"');
    await press(env, 'Tab');
    assert.strictEqual(env.active, a, 'wraps to the first');
    result = await press(env, 'Shift+Tab');
    assert.strictEqual(env.active, b, 'wraps to the last');
    assert.strictEqual(result.focused, '<button> "B"');
    env.active = null;
    await press(env, 'Tab');
    assert.strictEqual(env.active, a, 'from body: the first');
  });

  test('Tab on a page with nothing tabbable reports focused: null; a prevented Tab keydown keeps focus', async () => {
    const { env } = setup(el('p', {}, ['x']));
    assert.strictEqual((await press(env, 'Tab')).focused, null);
    const a = el('button', {}, ['A']);
    const b = el('button', {}, ['B']);
    const second = setup(a, b);
    second.env.active = a;
    second.env.prevented.add('keydown');
    const result = await press(second.env, 'Tab');
    assert.strictEqual(second.env.active, a);
    assert.strictEqual(result.focused, undefined);
  });
});
