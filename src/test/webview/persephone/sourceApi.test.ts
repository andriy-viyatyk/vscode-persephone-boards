import * as assert from 'assert';
import { createHandshake } from '../../../webview/persephone/handshake';
import { createSourceApi } from '../../../webview/persephone/source-api';
import { makeDeps } from './helpers';

function build() {
  const env = makeDeps();
  const handshake = createHandshake(env.transport.client, { error: () => undefined });
  const api = createSourceApi({ ...env.deps, whenHandshake: handshake.whenHandshake }).api as { getFilePath(): Promise<string | undefined> };
  return { ...env, api };
}

suite('persephone getFilePath', () => {
  test('awaits the handshake (called before the reply) and resolves the path', async () => {
    const { api, transport } = build();
    const pending = api.getFilePath();
    transport.respond(transport.posted[0].id, { filePath: '/work/a.fixture', contentHost: false, visible: true });
    assert.strictEqual(await pending, '/work/a.fixture');
  });

  test('undefined for a tab or view (no path in the reply)', async () => {
    const { api, transport } = build();
    transport.respond(transport.posted[0].id, { contentHost: false, visible: true });
    assert.strictEqual(await api.getFilePath(), undefined);
  });

  test('rejects only when the handshake failed', async () => {
    const { api, transport } = build();
    transport.fail(transport.posted[0].id, 'internal', 'gone');
    await assert.rejects(api.getFilePath(), { message: 'Persephone host is unavailable.' });
  });
});
