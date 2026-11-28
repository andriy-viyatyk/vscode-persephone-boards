import * as assert from 'assert';
import { isHiddenPage, isVisible, walkVisibility } from '../../webview/pageVisibility';
import { el, setup } from './fakeDom';

suite('pageVisibility', () => {
  test('attribute rules hide an element and its subtree', () => {
    const inner = el('button', {}, ['in']);
    const cases = [
      el('div', { hidden: '' }, [inner]),
      el('div', { 'aria-hidden': 'true' }, [el('button', {}, ['x'])]),
      el('div', { inert: '' }, [el('button', {}, ['x'])]),
      el('input', { type: 'hidden' }),
      el('script'),
    ];
    const { env } = setup(...cases);
    for (const node of cases) {
      assert.strictEqual(isVisible(node, env), false, node.tagName);
      assert.strictEqual(walkVisibility(node, env, true), 'skip');
    }
    assert.strictEqual(isVisible(inner, env), false, 'a descendant of a hidden element');
  });

  test('display:none hides; visibility:hidden hides only the element (child stays visible)', () => {
    const child = el('button', {}, ['c']);
    const parent = el('div', {}, [child]);
    const none = el('div');
    const { env } = setup(parent, none);
    env.styles.set(parent, { visibility: 'hidden' });
    env.styles.set(none, { display: 'none' });
    assert.strictEqual(isVisible(parent, env), false);
    assert.strictEqual(walkVisibility(parent, env, true), 'transparent');
    assert.strictEqual(isVisible(child, env), true);
    assert.strictEqual(isVisible(none, env), false);
  });

  test('zero size: hidden without visible descendants, transparent with one', () => {
    const lone = el('button', {}, ['z']);
    const child = el('button', {}, ['c']);
    const wrapper = el('div', {}, [child]);
    const { env } = setup(lone, wrapper);
    env.rects.set(lone, { width: 0, height: 0 });
    env.rects.set(wrapper, { width: 0, height: 0 });
    assert.strictEqual(isVisible(lone, env), false);
    assert.strictEqual(walkVisibility(lone, env, true), 'skip');
    assert.strictEqual(walkVisibility(wrapper, env, true), 'transparent');
    assert.strictEqual(isVisible(wrapper, env), true);
  });

  test('opacity:0 and off-screen are visible (not modelled as hidden)', () => {
    const { env } = setup(el('button', {}, ['o']));
    assert.strictEqual(isVisible(env.body.childNodes[0], env), true);
  });

  test('a 0x0 body switches the size rule off for the whole page', () => {
    const zero = el('button', {}, ['z']);
    const { env } = setup(zero);
    env.bodyRect = { width: 0, height: 0 };
    env.rects.set(zero, { width: 0, height: 0 });
    assert.strictEqual(isHiddenPage(env), true);
    assert.strictEqual(isVisible(zero, env), true);
    env.styles.set(zero, { display: 'none' });
    assert.strictEqual(isVisible(zero, env), false, 'the other rules still apply');
  });
});
