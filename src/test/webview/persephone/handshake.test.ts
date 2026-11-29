import * as assert from 'assert';
import { createHandshake, parseHandshake } from '../../../webview/persephone/handshake';
import { makeClient } from './helpers';

suite('persephone handshake', () => {
  test('sends one persephone.init eagerly and resolves the validated info', async () => {
    const transport = makeClient();
    const { whenHandshake } = createHandshake(transport.client, { error: () => undefined });
    assert.strictEqual(transport.posted.length, 1);
    assert.strictEqual(transport.posted[0].method, 'persephone.init');
    const first = whenHandshake();
    const second = whenHandshake();
    transport.respond(transport.posted[0].id, { filePath: '/a/b.txt', contentHost: true, visible: true, busy: true });
    assert.deepStrictEqual(await first, { filePath: '/a/b.txt', contentHost: true, visible: true, busy: true });
    assert.strictEqual(await second, await first);
    assert.strictEqual(transport.posted.length, 1);
  });

  test('a failure rejects with the plain host-unavailable error and logs once', async () => {
    const transport = makeClient();
    const logged: unknown[][] = [];
    const { whenHandshake } = createHandshake(transport.client, { error: (...args: unknown[]) => void logged.push(args) });
    transport.fail(transport.posted[0].id, 'internal', 'boom');
    await assert.rejects(whenHandshake(), (error: Error & { code?: string }) => {
      assert.strictEqual(error.message, 'Persephone host is unavailable.');
      assert.strictEqual(error.code, undefined);
      return true;
    });
    await assert.rejects(whenHandshake());
    assert.strictEqual(logged.length, 1);
  });

  test('malformed reply fields default', () => {
    assert.deepStrictEqual(parseHandshake({ filePath: 5, contentHost: 'yes', visible: 1, busy: 'yes' }), { contentHost: false, visible: false, busy: false });
    assert.deepStrictEqual(parseHandshake(undefined), { contentHost: false, visible: false, busy: false });
    assert.deepStrictEqual(parseHandshake({ filePath: '', contentHost: true, visible: true }), { contentHost: true, visible: true, busy: false });
  });
});
