import * as assert from 'assert';
import { createActionsApi } from '../../../webview/persephone/actions-api';
import { makeDeps } from './helpers';

type Actions = {
  notify(message: unknown, type?: unknown, options?: unknown): unknown;
  openRawLink(href: unknown, options?: unknown): Promise<void>;
  openContent(options: unknown): Promise<string>;
};

function build() {
  const errors: unknown[][] = [];
  const env = makeDeps({ log: { error: (...args: unknown[]) => void errors.push(args), warn: () => undefined } });
  return { ...env, errors, actions: createActionsApi(env.deps).api as Actions };
}

suite('persephone notify', () => {

  test('returns undefined (never a promise) and is fire-and-forget: no pending entry, no timer', () => {
    const { actions, transport } = build();
    const result = actions.notify('hello', 'info', { persistent: true });
    assert.strictEqual(result, undefined);
    assert.strictEqual(transport.posted.length, 1);
    assert.deepStrictEqual(transport.posted[0].params, { message: 'hello', type: 'info', persistent: true });
    assert.strictEqual(transport.posted[0].method, 'persephone.notify');
    // the host's answer carries an id nobody waits for: dropped without effect
    transport.respond(transport.posted[0].id, {});
  });

  test('error type also logs console.error("[board]", message); other types do not', () => {
    const { actions, transport, errors } = build();
    actions.notify('bad', 'error');
    actions.notify('fine', 'success');
    actions.notify('careful', 'warning');
    assert.deepStrictEqual(errors, [['[board]', 'bad']]);
    assert.strictEqual(transport.posted.length, 3);
  });

  test('persistent is sent as a boolean (true only when exactly true)', () => {
    const { actions, transport } = build();
    actions.notify('a');
    actions.notify('b', 'info', { persistent: 'yes' });
    assert.deepStrictEqual(transport.posted.map((request) => (request.params as { persistent: boolean }).persistent), [false, false]);
  });

  test('never throws, whatever the arguments or the sink does', () => {
    const { actions, deps } = build();
    assert.doesNotThrow(() => actions.notify(undefined));
    assert.doesNotThrow(() => actions.notify(() => 1, 'nonsense', 5));
    deps.client.fire = () => {
      throw new Error('cannot clone');
    };
    assert.doesNotThrow(() => actions.notify('x', 'error'));
  });
});

suite('persephone openRawLink and openContent', () => {
  test('openRawLink sends href and options, resolves undefined, rejects coded like the host and swallows its own rejection', async () => {
    const { actions, transport } = build();
    const ok = actions.openRawLink('/a/b.md', { revealLine: 3 });
    assert.deepStrictEqual(transport.posted[0].params, { href: '/a/b.md', options: { revealLine: 3 } });
    assert.strictEqual(transport.posted[0].method, 'persephone.openRawLink');
    transport.respond(transport.posted[0].id, {});
    assert.strictEqual(await ok, undefined);
    const failing = actions.openRawLink('x');
    transport.fail(transport.posted[1].id, 'invalid-params', 'A non-empty link is required.', 'invalid-argument');
    await assert.rejects(failing, (error: Error & { code?: string }) => error.code === 'invalid-argument');
  });

  test('openContent: page-side object check, the wire shape, the page id and the malformed reply', async () => {
    const { actions, transport } = build();
    await assert.rejects(actions.openContent(undefined), (error: Error & { code?: string }) => error.message === 'openContent() expects an options object, e.g. { editor: "md-view" }.' && error.code === undefined);
    assert.strictEqual(transport.posted.length, 0);
    const opened = actions.openContent({ editor: 'md-view', title: 'T', content: '# x', extra: 1 });
    assert.deepStrictEqual(transport.posted[0].params, { options: { editor: 'md-view', language: undefined, title: 'T', content: '# x' } });
    transport.respond(transport.posted[0].id, { pageId: 'untitled:T' });
    assert.strictEqual(await opened, 'untitled:T');
    const malformed = actions.openContent({ editor: 'md-view' });
    transport.respond(transport.posted[1].id, {});
    await assert.rejects(malformed, (error: Error & { code?: string }) => error.message === 'Malformed persephone.openContent() response.' && error.code === undefined);
    const hostFailure = actions.openContent({ editor: '' });
    transport.fail(transport.posted[2].id, 'io-error', 'openContent() requires an "editor" id, e.g. { editor: "md-view" }.');
    await assert.rejects(hostFailure, (error: Error & { code?: string }) => error.code === undefined);
  });
});
