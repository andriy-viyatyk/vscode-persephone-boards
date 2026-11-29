// The agent page tools and the board chrome (US-059): the chrome lives in a shadow root, so the tools read its roots through
// `PageEnv.chromeRoots()`. DOM-free over the fakes; the real shadow root is proved by the chrome integration test.
import * as assert from 'assert';
import { parseSnapshotArgs, parseWaitForArgs } from '../../debug/pageCommandProtocol';
import { clickTarget } from '../../webview/pageActions';
import { takeSnapshot } from '../../webview/pageSnapshot';
import { RefTable } from '../../webview/pageTargets';
import { startWait } from '../../webview/pageWait';
import { el, setup, type FakeEnv, type FakeNode } from './fakeDom';

function withChrome(): { env: FakeEnv; toolbar: FakeNode; footer: FakeNode; go: FakeNode } {
  const go = el('button', { class: 'go', 'data-name': 'board-toolbar-control-go' }, ['Go']);
  const toolbar = el('div', { class: 'bar' }, [go]);
  const footer = el('div', { class: 'bar' }, [el('span', { class: 'status' }, ['12 items'])]);
  const { env } = setup(el('h1', {}, ['Board']), el('button', { class: 'own' }, ['Own']));
  env.chrome = [toolbar, footer];
  return { env, toolbar, footer, go };
}

async function click(env: FakeEnv, target: string): Promise<unknown> {
  const promise = clickTarget({ target }, new RefTable(), env);
  env.timers.advance(1);
  return promise;
}

suite('page tools reach the board chrome', () => {
  test('a ref-less selector finds a control that is only in the chrome', async () => {
    const { env, go } = withChrome();
    const result = await click(env, '.go');
    assert.deepStrictEqual(result, { ok: true, target: '<button> "Go"', matches: 1 });
    assert.ok(env.events.some((event) => event.node === go && event.type === 'native-click'));
  });

  test('the board\'s own match comes first, and counts include the chrome', () => {
    const { env } = withChrome();
    assert.strictEqual(env.queryAll('.bar').length, 2);
    assert.strictEqual(env.queryAll('button').length, 2);
    assert.strictEqual(env.querySelector('button')?.textContent, 'Own');
  });

  test('a snapshot without a selector lists the board, then the chrome, with refs for the controls', () => {
    const { env } = withChrome();
    const text = takeSnapshot(parseSnapshotArgs({}), new RefTable(), env).text;
    const lines = text.split('\n');
    assert.ok(lines[0].includes('2 refs'), lines[0]);
    assert.ok(lines.indexOf('- button "Own" [e1]') < lines.indexOf('- button "Go" [e2]'), text);
    assert.ok(text.includes('text "12 items"'), text);
  });

  test('a snapshot with a selector is unchanged: it does not add the chrome', () => {
    const { env } = withChrome();
    const text = takeSnapshot(parseSnapshotArgs({ selector: 'h1' }), new RefTable(), env).text;
    assert.ok(!text.includes('Go'), text);
  });

  test('waitFor text sees the footer text', async () => {
    const { env } = withChrome();
    const result = await startWait(parseWaitForArgs({ text: '12 items' }), env).promise;
    assert.strictEqual((result as { ok: boolean }).ok, true);
  });

  test('waitFor selector counts a chrome match as visible', async () => {
    const { env } = withChrome();
    const result = await startWait(parseWaitForArgs({ selector: '.go' }), env).promise;
    assert.strictEqual((result as { ok: boolean }).ok, true);
  });

  test('with no chrome roots nothing changes', () => {
    const { env } = setup(el('h1', {}, ['Board']), el('button', { class: 'own' }, ['Own']));
    assert.strictEqual(env.chromeRoots().length, 0);
    assert.strictEqual(env.queryAll('button').length, 1);
    const text = takeSnapshot(parseSnapshotArgs({}), new RefTable(), env).text;
    assert.deepStrictEqual(text.split('\n').slice(1), ['- heading "Board" level=1', '- button "Own" [e1]']);
    assert.strictEqual(env.getVisibleText(), '');
  });
});
