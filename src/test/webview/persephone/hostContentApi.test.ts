import * as assert from 'assert';
import { MAX_DOCUMENT_CHARS } from '../../../bridge/documentText';
import { createHostContentApi } from '../../../webview/persephone/host-content-api';
import type { HandshakeInfo } from '../../../webview/persephone/types';
import { makeDeps } from './helpers';

type Host = {
  getContent(): Promise<string>;
  getLanguage(): Promise<string | undefined>;
  setContent(content: unknown): void;
  onContentChange(cb: (content: string, language?: string) => void): () => void;
  save(): void;
  streamUrl?: unknown;
};

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const NOT_HOST = 'persephone.host is available only for content-host boards';

function build(info: HandshakeInfo = { contentHost: true, visible: true, busy: false }) {
  const errors: unknown[][] = [];
  const warnings: unknown[][] = [];
  const env = makeDeps({
    whenHandshake: () => Promise.resolve(info),
    log: { error: (...args: unknown[]) => void errors.push(args), warn: (...args: unknown[]) => void warnings.push(args) },
  });
  const host = (createHostContentApi(env.deps).api as { host: Host }).host;
  return { ...env, host, errors, warnings };
}

function sent(env: ReturnType<typeof build>, method: string) {
  return env.transport.posted.filter((message) => message.method === method);
}

/** Lets the handshake settle, answers the initial fetch. */
async function answerInitial(env: ReturnType<typeof build>, payload: unknown = { content: 'a\r\nb', language: 'plaintext', version: 1 }) {
  await flush();
  const [request] = sent(env, 'persephone.host.content');
  assert.ok(request, 'initial persephone.host.content request');
  env.transport.respond(request.id, payload);
  await flush();
}

suite('persephone host content', () => {
  test('own keys: no streamUrl', () => {
    const { host } = build();
    assert.deepStrictEqual(Object.keys(host).sort(), ['getContent', 'getLanguage', 'onContentChange', 'save', 'setContent']);
    assert.strictEqual(host.streamUrl, undefined);
  });

  test('a board that is not a content host: getContent/getLanguage reject with the exact plain error, the rest is inert', async () => {
    const env = build({ contentHost: false, visible: true, busy: false });
    for (const call of [() => env.host.getContent(), () => env.host.getLanguage()]) {
      await assert.rejects(call(), (error: Error & { code?: string }) => {
        assert.strictEqual(error.message, NOT_HOST);
        assert.strictEqual(error.code, undefined);
        return true;
      });
    }
    let called = 0;
    env.host.onContentChange(() => void called++);
    assert.doesNotThrow(() => env.host.setContent('x'));
    assert.doesNotThrow(() => env.host.save());
    await flush();
    assert.strictEqual(called, 0);
    assert.strictEqual(sent(env, 'persephone.host.content').length, 0, 'no content fetch');
  });

  test('initial fetch emits once to a listener registered at load, not to a late one', async () => {
    const env = build();
    const early: unknown[][] = [];
    env.host.onContentChange((...args) => void early.push(args));
    await answerInitial(env);
    assert.deepStrictEqual(early, [['a\r\nb', 'plaintext']]);
    const late: unknown[][] = [];
    env.host.onContentChange((...args) => void late.push(args));
    assert.deepStrictEqual(late, []);
    assert.strictEqual(await env.host.getContent(), 'a\r\nb');
    assert.strictEqual(await env.host.getLanguage(), 'plaintext');
  });

  test('getContent waits for the initial reply', async () => {
    const env = build();
    const pending = env.host.getContent();
    await answerInitial(env, { content: 'late', language: 'json', version: 2 });
    assert.strictEqual(await pending, 'late');
  });

  test('getContent after setContent returns the written value, also before the initial reply', async () => {
    const env = build();
    env.host.setContent('mine');
    assert.strictEqual(await env.host.getContent(), 'mine');
  });

  test('events apply content and language, call listeners with both; a lower version is ignored', async () => {
    const env = build();
    await answerInitial(env, { content: 'one', language: 'plaintext', version: 5 });
    const seen: unknown[][] = [];
    env.host.onContentChange((...args) => void seen.push(args));
    env.transport.event('persephone.host.contentChanged', { content: 'two', language: 'markdown', version: 6 });
    env.transport.event('persephone.host.contentChanged', { content: 'old', language: 'markdown', version: 4 });
    assert.deepStrictEqual(seen, [['two', 'markdown']]);
    assert.strictEqual(await env.host.getContent(), 'two');
    assert.strictEqual(await env.host.getLanguage(), 'markdown');
  });

  test('an event that raced the initial fetch is not applied out of order', async () => {
    const env = build();
    await flush();
    env.transport.event('persephone.host.contentChanged', { content: 'newer', language: 'x', version: 9 });
    const [request] = sent(env, 'persephone.host.content');
    assert.ok(request);
    env.transport.respond(request.id, { content: 'stale', language: 'x', version: 8 });
    await flush();
    assert.strictEqual(await env.host.getContent(), 'newer');
  });

  test('setContent is sync void, fires once, coerces a non-string on the wire but keeps the raw value locally', async () => {
    const env = build();
    const result = env.host.setContent('text');
    assert.strictEqual(result, undefined);
    assert.strictEqual(sent(env, 'persephone.host.setContent').length, 1);
    assert.deepStrictEqual(sent(env, 'persephone.host.setContent')[0].params, { content: 'text' });
    env.host.setContent(42);
    assert.deepStrictEqual(sent(env, 'persephone.host.setContent')[1].params, { content: '' });
    assert.strictEqual(await env.host.getContent(), 42 as unknown as string);
  });

  test('setContent above the cap is refused, logged and not stored', async () => {
    const env = build();
    env.host.setContent('keep');
    env.host.setContent('x'.repeat(MAX_DOCUMENT_CHARS + 1));
    assert.strictEqual(env.errors.length, 1);
    assert.strictEqual(env.errors[0][0], '[host.setContent]');
    assert.strictEqual(sent(env, 'persephone.host.setContent').length, 1);
    assert.strictEqual(await env.host.getContent(), 'keep');
  });

  test('save fires persephone.host.save', () => {
    const env = build();
    env.host.save();
    assert.strictEqual(sent(env, 'persephone.host.save').length, 1);
  });

  test('unsubscribe works; a throwing callback is logged and the others run', async () => {
    const env = build();
    await answerInitial(env);
    let a = 0;
    let b = 0;
    const offA = env.host.onContentChange(() => void a++);
    env.host.onContentChange(() => {
      throw new Error('bad');
    });
    env.host.onContentChange(() => void b++);
    env.transport.event('persephone.host.contentChanged', { content: 'x', language: 'l', version: 2 });
    assert.deepStrictEqual([a, b], [1, 1]);
    assert.strictEqual(env.errors.length, 1);
    offA();
    env.transport.event('persephone.host.contentChanged', { content: 'y', language: 'l', version: 3 });
    assert.deepStrictEqual([a, b], [1, 2]);
  });

  test('a tooLarge event is ignored with one warning', async () => {
    const env = build();
    await answerInitial(env);
    let called = 0;
    env.host.onContentChange(() => void called++);
    env.transport.event('persephone.host.contentChanged', { language: 'l', version: 3, tooLarge: true });
    env.transport.event('persephone.host.contentChanged', { language: 'l', version: 4, tooLarge: true });
    assert.strictEqual(called, 0);
    assert.strictEqual(env.warnings.length, 1);
    assert.strictEqual(await env.host.getContent(), 'a\r\nb');
  });

  test('an over-cap initial fetch rejects getContent with a plain error and never settles ready', async () => {
    const env = build();
    const pending = env.host.getContent();
    await flush();
    const [request] = sent(env, 'persephone.host.content');
    assert.ok(request);
    env.transport.fail(request.id, 'limit-exceeded', 'The document is longer than 8388608 characters.');
    await assert.rejects(pending, (error: Error & { code?: string }) => {
      assert.strictEqual(error.message, 'The document is longer than 8388608 characters.');
      assert.strictEqual(error.code, undefined);
      return true;
    });
    await assert.rejects(env.host.getLanguage());
  });
});
