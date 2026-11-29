import * as assert from 'assert';
import { PageCommandError, parseCheckArgs, parseSelectArgs } from '../../debug/pageCommandProtocol';
import { selectOptions, setChecked } from '../../webview/pageForms';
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

async function run<T>(env: FakeEnv, action: () => Promise<T>): Promise<T> {
  const promise = action();
  env.timers.advance(1);
  return promise;
}

const select = (env: FakeEnv, target: string, values: string | string[]) => run(env, () => selectOptions(parseSelectArgs({ target, values }), new RefTable(), env));
const check = (env: FakeEnv, target: string, desired = true) => run(env, () => setChecked(parseCheckArgs({ target }), desired, new RefTable(), env));
const kinds = (env: FakeEnv) => env.events.map((event) => event.type);

function option(value: string, label: string, props: Partial<FakeNode> = {}, attrs: Record<string, string> = {}): FakeNode {
  return el('option', { value, ...attrs }, [label], { value, selected: false, ...props });
}

function selectEl(options: FakeNode[], attrs: Record<string, string> = {}): FakeNode {
  return el('select', { id: 'c', ...attrs }, options, { options, value: '' });
}

suite('pageForms: select', () => {
  test('by value, then by label; focus, input then change; the result lists the selected values', async () => {
    const colors = selectEl([option('r', 'Red'), option('g', 'Green'), option('b', 'Blue')]);
    const { env } = setup(colors);
    const byValue = await select(env, '#c', 'g');
    assert.deepStrictEqual([byValue.ok, byValue.matches, byValue.selected], [true, 1, ['g']]);
    assert.ok(byValue.target.startsWith('<select>'), byValue.target);
    assert.deepStrictEqual(kinds(env), ['input', 'change']);
    assert.ok(env.calls.includes('focus:SELECT'));
    env.events.length = 0;
    const byLabel = await select(env, '#c', 'Blue');
    assert.deepStrictEqual(byLabel.selected, ['b']);
  });

  test('a miss lists the options and changes nothing', async () => {
    const colors = selectEl([option('r', 'Red'), option('g', 'Green')]);
    const { env } = setup(colors);
    await assert.rejects(select(env, '#c', 'Purple'), /no option matches "Purple"; options: "Red", "Green"/);
    assert.strictEqual(env.events.length, 0);
    assert.strictEqual(await expectCode(select(env, '#c', 'Purple')), 'invalid-params');
  });

  test('several values need multiple; multiple sets every option; duplicates collapse', async () => {
    const single = selectEl([option('a', 'A'), option('b', 'B')]);
    const { env } = setup(single);
    await assert.rejects(select(env, '#c', ['a', 'b']), /Cannot select multiple values on a single-select element\./);
    const options = [option('a', 'A'), option('b', 'B'), option('c', 'C')];
    const multi = selectEl(options, { multiple: '' });
    const second = setup(multi);
    const result = await select(second.env, '#c', ['a', 'c', 'a']);
    assert.deepStrictEqual(result.selected, ['a', 'c']);
    assert.ok(second.env.calls.includes('set-selected-options'));
    assert.deepStrictEqual(options.map((entry) => entry.selected), [true, false, true]);
  });

  test('a disabled option, an option in a disabled optgroup and a non-select are refused', async () => {
    const off = option('x', 'Off', {}, { disabled: '' });
    const inGroup = option('y', 'InGroup');
    const group = el('optgroup', { disabled: '' }, [inGroup]);
    const colors = selectEl([option('r', 'Red'), off, inGroup]);
    inGroup.parentNode = group;
    const div = el('div', { id: 'd' }, ['not a select']);
    const { env } = setup(colors, div);
    assert.strictEqual(await expectCode(select(env, '#c', 'x')), 'disabled');
    assert.strictEqual(await expectCode(select(env, '#c', 'y')), 'disabled');
    assert.strictEqual(await expectCode(select(env, '#d', 'x')), 'not-selectable');
    assert.strictEqual(env.events.length, 0);
  });

  test('disabled and hidden selects follow the click rules', async () => {
    const off = selectEl([option('a', 'A')], { id: 'off', disabled: '' });
    const hidden = selectEl([option('a', 'A')], { id: 'hid', hidden: '' });
    const { env } = setup(off, hidden);
    assert.strictEqual(await expectCode(select(env, '#off', 'a')), 'disabled');
    assert.strictEqual(await expectCode(select(env, '#hid', 'a')), 'not-visible');
  });
});

suite('pageForms: check and uncheck', () => {
  const toggle = (env: FakeEnv, ...nodes: FakeNode[]) => {
    env.onNativeClick = (node) => {
      if (nodes.includes(node)) {
        node.checked = !node.checked;
      }
    };
  };

  test('check clicks an unchecked checkbox once and reports the change', async () => {
    const box = el('input', { id: 'b', type: 'checkbox' }, [], { checked: false });
    const { env } = setup(box);
    toggle(env, box);
    const result = await check(env, '#b');
    assert.deepStrictEqual(result, { ok: true, target: '<input>', matches: 1, checked: true, changed: true });
    assert.deepStrictEqual(kinds(env), ['mousedown', 'mouseup', 'native-click']);
    env.events.length = 0;
    const result2 = await check(env, '#b', false);
    assert.deepStrictEqual([result2.checked, result2.changed], [false, true]);
  });

  test('already in the requested state: no event, changed false', async () => {
    const box = el('input', { id: 'b', type: 'checkbox' }, [], { checked: true });
    const { env } = setup(box);
    const result = await check(env, '#b');
    assert.deepStrictEqual([result.checked, result.changed], [true, false]);
    assert.strictEqual(env.events.length, 0);
  });

  test('a radio can be checked but not unchecked; other elements are not-checkable', async () => {
    const radio = el('input', { id: 'r', type: 'radio' }, [], { checked: false });
    const custom = el('div', { id: 'sw', role: 'switch', 'aria-checked': 'false' }, ['switch']);
    const { env } = setup(radio, custom);
    toggle(env, radio);
    assert.strictEqual((await check(env, '#r')).changed, true);
    await assert.rejects(check(env, '#r', false), /A radio button cannot be unchecked\./);
    assert.strictEqual(await expectCode(check(env, '#sw')), 'not-checkable');
    assert.strictEqual(await expectCode(check(env, '#sw', false)), 'not-checkable');
  });

  test('a hidden input with a visible label: the label is clicked', async () => {
    const box = el('input', { id: 'b', type: 'checkbox', hidden: '' }, [], { checked: false });
    const label = el('label', { id: 'l' }, ['Agree', box]);
    box.labels = [label];
    const { env } = setup(label);
    env.onNativeClick = (node) => {
      if (node === label) {
        box.checked = true;
      }
    };
    const result = await check(env, '#b');
    assert.deepStrictEqual([result.checked, result.changed], [true, true]);
    assert.ok(env.events.some((event) => event.type === 'native-click' && event.node === label));
  });

  test('a hidden input with no visible label keeps not-visible; disabled stays disabled', async () => {
    const hidden = el('input', { id: 'h', type: 'checkbox', hidden: '' }, [], { checked: false });
    const off = el('input', { id: 'o', type: 'checkbox', disabled: '' }, [], { checked: false });
    const { env } = setup(hidden, off);
    assert.strictEqual(await expectCode(check(env, '#h')), 'not-visible');
    assert.strictEqual(await expectCode(check(env, '#o')), 'disabled');
  });

  test('a click that does not change the state fails with state-unchanged', async () => {
    const box = el('input', { id: 'b', type: 'checkbox' }, [], { checked: false });
    const { env } = setup(box);
    assert.strictEqual(await expectCode(check(env, '#b')), 'state-unchanged');
  });

  test('stale refs and missing targets', async () => {
    const box = el('input', { id: 'b', type: 'checkbox' }, [], { checked: false });
    const { env } = setup(box);
    assert.strictEqual(await expectCode(check(env, '#missing')), 'not-found');
    box.isConnected = false;
    assert.strictEqual(await expectCode(check(env, '#b')), 'stale-ref');
  });
});
