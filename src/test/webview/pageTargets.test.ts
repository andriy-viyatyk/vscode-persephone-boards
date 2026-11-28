import * as assert from 'assert';
import { PageCommandError, REF_PATTERN } from '../../debug/pageCommandProtocol';
import { RefTable, isRefTarget, resolveTarget } from '../../webview/pageTargets';
import { el, setup } from './fakeDom';

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof PageCommandError ? error.code : 'other';
  }
  return undefined;
}

suite('pageTargets', () => {
  test('refs and selectors are told apart', () => {
    for (const ref of ['e1', 'e42', 'e999999']) {
      assert.ok(isRefTarget(ref) && REF_PATTERN.test(ref), ref);
    }
    for (const selector of ['e0', 'e01', 'e', 'e1a', 'button', '#e1', 'E1', 'e1000000']) {
      assert.ok(!isRefTarget(selector), selector);
    }
  });

  test('the counter continues across snapshots; an old ref is stale-ref', () => {
    const { body } = setup(el('button'));
    const table = new RefTable();
    table.begin();
    table.issue(body);
    table.issue(body);
    table.begin();
    assert.strictEqual(table.issue(body), 'e3');
    assert.strictEqual(code(() => table.resolve('e1')), 'stale-ref');
    assert.strictEqual(table.resolve('e3'), body);
    assert.strictEqual(code(() => table.resolve('e9')), 'stale-ref');
  });

  test('a detached element is stale-ref', () => {
    const { body } = setup(el('button'));
    const table = new RefTable();
    table.begin();
    table.issue(body);
    body.isConnected = false;
    assert.strictEqual(code(() => table.resolve('e1')), 'stale-ref');
  });

  test('a ref before any snapshot is no-snapshot', () => {
    const { env } = setup(el('button'));
    assert.strictEqual(code(() => resolveTarget('e1', new RefTable(), env)), 'no-snapshot');
  });

  test('selectors: first match with the match count; invalid-selector; not-found', () => {
    const { env } = setup(el('button', { class: 'b' }), el('button', { class: 'b' }), el('div'));
    const table = new RefTable();
    const resolved = resolveTarget('.b', table, env);
    assert.strictEqual(resolved.matches, 2);
    assert.strictEqual(resolved.node, env.body.childNodes[0]);
    assert.strictEqual(code(() => resolveTarget('a!!b', table, env)), 'invalid-selector');
    assert.strictEqual(code(() => resolveTarget('#nothing', table, env)), 'not-found');
  });
});
