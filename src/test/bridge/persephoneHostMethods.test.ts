import * as assert from 'assert';
import type { BridgeMethod } from '../../bridge/bridgeMethods';
import { MAX_DOCUMENT_CHARS } from '../../bridge/documentText';
import { createPersephoneHostMethods, type ContentHostPort } from '../../bridge/persephoneHostMethods';
import { BridgeFailure } from '../../bridge/protocol';

function fakeHost(calls: string[] = []): ContentHostPort {
  return {
    readContent: () => Promise.resolve({ content: 'a\r\nb', language: 'plaintext', version: 3 }),
    setText: (text) => {
      calls.push(`set:${text}`);
      return Promise.resolve({ changed: true });
    },
    save: () => {
      calls.push('save');
      return Promise.resolve(true);
    },
  };
}

function methods(options: { path?: string; contentHost?: ContentHostPort; visible?: boolean; busy?: boolean; warnings?: string[] }) {
  const table = createPersephoneHostMethods({
    hostedFilePath: () => options.path,
    contentHost: options.contentHost,
    visible: () => options.visible ?? true,
    busy: () => options.busy ?? false,
    log: { warn: (message) => void options.warnings?.push(message) },
  });
  const call = (name: string, params?: unknown): unknown => {
    const method = table.find((candidate: BridgeMethod) => candidate.name === name);
    assert.ok(method, name);
    return method.handler({ params } as never);
  };
  return { call, table };
}

suite('createPersephoneHostMethods', () => {
  test('no method requires a permission', () => {
    assert.ok(methods({}).table.every((method) => method.requires === undefined));
  });

  test('init shapes: tab/view, simple editor, content-host editor', async () => {
    assert.deepStrictEqual(methods({ visible: false }).call('persephone.init'), { contentHost: false, visible: false, busy: false });
    assert.deepStrictEqual(methods({ path: '/a/b.txt' }).call('persephone.init'), { contentHost: false, visible: true, busy: false, filePath: '/a/b.txt' });
    assert.deepStrictEqual(methods({ busy: true }).call('persephone.init'), { contentHost: false, visible: true, busy: true });
    assert.deepStrictEqual(methods({ path: '/a/b.txt', contentHost: fakeHost() }).call('persephone.init'), {
      contentHost: true,
      visible: true,
      busy: false,
      filePath: '/a/b.txt',
    });
  });

  test('host.content rejects without a content host, with Persephone text and no board code', () => {
    const { call } = methods({});
    assert.throws(
      () => call('persephone.host.content'),
      (error: unknown) =>
        error instanceof BridgeFailure &&
        error.message === 'persephone.host is available only for content-host boards' &&
        error.boardCode === undefined,
    );
  });

  test('host.content returns the raw content, language and version', async () => {
    assert.deepStrictEqual(await methods({ contentHost: fakeHost() }).call('persephone.host.content'), {
      content: 'a\r\nb',
      language: 'plaintext',
      version: 3,
    });
  });

  test('setContent and save resolve {} without a content host and do nothing', async () => {
    const { call } = methods({});
    assert.deepStrictEqual(await call('persephone.host.setContent', { content: 'x' }), {});
    assert.deepStrictEqual(await call('persephone.host.save'), {});
  });

  test('setContent coerces a non-string to the empty string and enforces the cap', async () => {
    const calls: string[] = [];
    const { call } = methods({ contentHost: fakeHost(calls) });
    await call('persephone.host.setContent', { content: 42 });
    await call('persephone.host.setContent', undefined);
    assert.deepStrictEqual(calls, ['set:', 'set:']);
    assert.throws(
      () => call('persephone.host.setContent', { content: 'x'.repeat(MAX_DOCUMENT_CHARS + 1) }),
      (error: unknown) => error instanceof BridgeFailure && error.code === 'limit-exceeded',
    );
  });

  test('a setContent followed at once by a save reaches the port in order', async () => {
    const calls: string[] = [];
    const { call } = methods({ contentHost: fakeHost(calls) });
    const first = call('persephone.host.setContent', { content: 'one' });
    const second = call('persephone.host.save');
    assert.deepStrictEqual(calls, ['set:one', 'save']);
    await Promise.all([first, second]);
  });

  test('a failed edit or save is logged and resolves {}', async () => {
    const warnings: string[] = [];
    const port: ContentHostPort = {
      readContent: () => Promise.reject(new Error('x')),
      setText: () => Promise.reject(new Error('no edit')),
      save: () => Promise.reject(new Error('no save')),
    };
    const { call } = methods({ contentHost: port, warnings });
    assert.deepStrictEqual(await call('persephone.host.setContent', { content: 'x' }), {});
    assert.deepStrictEqual(await call('persephone.host.save'), {});
    assert.strictEqual(warnings.length, 2);
    assert.match(warnings[0], /no edit/);
  });
});
