import * as assert from 'assert';
import { VAR_TIMEOUT_MS } from '../../../webview/persephone/errors';
import { createVarsApi } from '../../../webview/persephone/vars-api';
import { makeClient, makeDeps } from './helpers';

type Vars = {
  get(name: string, env?: string): Promise<string | undefined>;
  set(name: string, value: string, env?: string): Promise<void>;
  list(env?: string): Promise<string[]>;
  keys(env?: string): Promise<string[]>;
  delete(name: string, env?: string): Promise<void>;
};

function setup() {
  const env = makeDeps();
  return { ...env, vars: (createVarsApi(env.deps).api as { var: Vars }).var };
}

suite('persephone var', () => {
  test('only get/set/list/keys/delete exist: no show', () => {
    const { vars } = setup();
    assert.deepStrictEqual(Object.keys(vars).sort(), ['delete', 'get', 'keys', 'list', 'set']);
  });

  test('argument shapes: env is sent only when given', async () => {
    const { vars, transport } = setup();
    const calls = [
      vars.get('a'),
      vars.get('a', 'prod'),
      vars.set('a', 'v'),
      vars.set('a', 'v', 'prod'),
      vars.list(),
      vars.list('prod'),
      vars.keys(),
      vars.delete('a'),
      vars.delete('a', 'prod'),
    ];
    transport.posted.forEach((request) => transport.respond(request.id, {}));
    await Promise.all(calls);
    assert.deepStrictEqual(
      transport.posted.map((request) => [request.method, request.params]),
      [
        ['persephone.var.get', { name: 'a' }],
        ['persephone.var.get', { name: 'a', env: 'prod' }],
        ['persephone.var.set', { name: 'a', value: 'v' }],
        ['persephone.var.set', { name: 'a', value: 'v', env: 'prod' }],
        ['persephone.var.list', {}],
        ['persephone.var.list', { env: 'prod' }],
        ['persephone.var.keys', {}],
        ['persephone.var.delete', { name: 'a' }],
        ['persephone.var.delete', { name: 'a', env: 'prod' }],
      ],
    );
  });

  test('results: get is a string or undefined, list and keys are the names', async () => {
    const { vars, transport } = setup();
    const found = vars.get('a');
    transport.respond(1, { value: 'secret' });
    assert.strictEqual(await found, 'secret');
    const missing = vars.get('b');
    transport.respond(2, {});
    assert.strictEqual(await missing, undefined);
    const list = vars.list();
    transport.respond(3, { names: ['x', 'y'] });
    assert.deepStrictEqual(await list, ['x', 'y']);
    const keys = vars.keys();
    transport.respond(4, { names: ['z'] });
    assert.deepStrictEqual(await keys, ['z']);
  });

  test('a failure with a boardCode is a coded Error; one without is plain', async () => {
    const { vars, transport } = setup();
    const coded = vars.get('a');
    transport.fail(1, 'io-error', 'Failed to load the board environment variables.', 'board-vars-unavailable');
    await assert.rejects(coded, (error: unknown) => error instanceof Error && (error as Error & { code?: string }).code === 'board-vars-unavailable' && error.message === 'Failed to load the board environment variables.');
    const untrusted = vars.set('a', 'v');
    transport.fail(2, 'permission-denied', 'This board is no longer trusted.', 'untrusted');
    await assert.rejects(untrusted, (error: unknown) => (error as Error & { code?: string }).code === 'untrusted');
    const plain = vars.list();
    transport.fail(3, 'internal', 'internal error');
    await assert.rejects(plain, (error: unknown) => error instanceof Error && !('code' in error));
  });

  test('var requests wait up to 60 seconds, not the default 30', async () => {
    const seen: (number | undefined)[] = [];
    const transport = makeClient(10);
    const original = transport.client.request.bind(transport.client);
    transport.client.request = (method, params, options) => {
      seen.push(options?.timeoutMs);
      return original(method, params, options);
    };
    const { deps } = makeDeps({ client: transport.client });
    const vars = (createVarsApi(deps).api as { var: Vars }).var;
    const pending = vars.get('a');
    transport.respond(1, {});
    await pending;
    assert.deepStrictEqual(seen, [VAR_TIMEOUT_MS]);
    assert.strictEqual(VAR_TIMEOUT_MS, 60_000);
  });
});
