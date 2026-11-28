import * as assert from 'assert';
import type { CallOutcome } from '../../agent/callAdapter';
import type { CallKind } from '../../agent/callClassifier';
import type { CallInput } from '../../agent/callInput';
import {
  FORWARD_HOOK_NAME,
  MAX_FORWARD_RESPONSE_CHARS,
  registerForwardHook,
  tokensEqual,
  type ForwardTarget,
} from '../../vision/forwardHook';
import { TEST_TOKEN_ENV } from '../../vision/testInstanceLauncher';

const TOKEN = 'a'.repeat(64);

class FakeTarget implements ForwardTarget {
  classified: CallInput[] = [];
  invoked: Array<{ input: unknown; readsOnly: boolean }> = [];
  kind: CallKind = 'read';
  outcome: CallOutcome = { blocks: ['{"ok":1}'], images: [], isError: false };
  failWith: Error | undefined;
  async classify(input: CallInput): Promise<CallKind> {
    this.classified.push(input);
    if (this.failWith) {
      throw this.failWith;
    }
    return input.path === '' ? 'read' : this.kind;
  }
  async invoke(input: unknown, options: { readsOnly: boolean }): Promise<CallOutcome> {
    this.invoked.push({ input, readsOnly: options.readsOnly });
    if (this.failWith) {
      throw this.failWith;
    }
    return this.outcome;
  }
}

function install(env: Record<string, string | undefined>, target = new FakeTarget()) {
  const globalObject: Record<string, unknown> = {};
  const logs: string[] = [];
  const hook = registerForwardHook({ env, target, globalObject, log: (message) => logs.push(message) });
  const call = (request: unknown) => (globalObject[FORWARD_HOOK_NAME] as (raw: unknown) => Promise<string>)(request);
  return { globalObject, logs, hook, target, call };
}

const base = { v: 1, token: TOKEN };

suite('forwardHook', () => {
  test('not installed when the token env is absent, empty or shorter than 32 characters; the log never has the token', () => {
    for (const value of [undefined, '', 'short-token']) {
      const { globalObject, logs } = install({ [TEST_TOKEN_ENV]: value });
      assert.strictEqual(globalObject[FORWARD_HOOK_NAME], undefined, String(value));
      assert.ok(!logs.join('\n').includes('short-token'));
    }
    assert.ok(install({ [TEST_TOKEN_ENV]: 'short-token' }).logs.some((line) => line.includes('shorter than 32')));
  });

  test('installed with a long token; dispose removes it; the log has no token', () => {
    const { globalObject, hook, logs } = install({ [TEST_TOKEN_ENV]: TOKEN });
    assert.strictEqual(typeof globalObject[FORWARD_HOOK_NAME], 'function');
    assert.ok(!logs.join('\n').includes(TOKEN));
    hook.dispose();
    assert.strictEqual(globalObject[FORWARD_HOOK_NAME], undefined);
  });

  test('the token is checked first: wrong, wrong-length, missing and non-string tokens return bad-token and call nothing', async () => {
    const { call, target } = install({ [TEST_TOKEN_ENV]: TOKEN });
    for (const token of ['b'.repeat(64), 'a', '', undefined, 5, null, { x: 1 }]) {
      const reply = JSON.parse(await call({ v: 1, token, op: 'invoke', path: 'x()', expect: 'mutation' }));
      assert.deepStrictEqual(reply, { v: 1, ok: false, code: 'bad-token' });
    }
    assert.deepStrictEqual(JSON.parse(await call(undefined)), { v: 1, ok: false, code: 'bad-token' });
    assert.deepStrictEqual(JSON.parse(await call('nope')), { v: 1, ok: false, code: 'bad-token' });
    // a bad token is rejected before the rest is even validated
    assert.strictEqual(JSON.parse(await call({ token: 'x', v: 99 })).code, 'bad-token');
    assert.strictEqual(target.classified.length, 0);
    assert.strictEqual(target.invoked.length, 0);
  });

  test('tokensEqual compares through hashes: different lengths give false without throwing', () => {
    assert.strictEqual(tokensEqual(TOKEN, TOKEN), true);
    assert.strictEqual(tokensEqual('a', TOKEN), false);
    assert.strictEqual(tokensEqual(`${TOKEN}extra`, TOKEN), false);
    assert.strictEqual(tokensEqual(undefined, TOKEN), false);
  });

  test('request validation', async () => {
    const { call, target } = install({ [TEST_TOKEN_ENV]: TOKEN });
    const bad: Record<string, unknown>[] = [
      { ...base, v: 2, op: 'classify', path: '' },
      { ...base, op: 'explode', path: '' },
      { ...base, op: 'invoke', path: 'x()' },
      { ...base, op: 'invoke', path: 'x()', expect: 'maybe' },
      { ...base, op: 'classify', path: 'x', args: 'no' },
      { ...base, op: 'classify', path: 'x'.repeat(10_001) },
      { ...base, op: 'classify', path: 5 },
      { ...base, op: 'invoke', path: 'x', expect: 'read', maxLength: 0 },
    ];
    for (const request of bad) {
      const reply = JSON.parse(await call(request));
      assert.strictEqual(reply.code, 'bad-request', JSON.stringify(request).slice(0, 80));
      assert.ok(!JSON.stringify(reply).includes(TOKEN));
    }
    assert.strictEqual(target.classified.length + target.invoked.length, 0);
  });

  test('classify returns the target kind, the empty path is read; invoke passes readsOnly from expect', async () => {
    const { call, target } = install({ [TEST_TOKEN_ENV]: TOKEN });
    target.kind = 'method';
    assert.deepStrictEqual(JSON.parse(await call({ ...base, op: 'classify', path: 'a.b', args: [1] })), { v: 1, ok: true, kind: 'method' });
    assert.deepStrictEqual(target.classified[0], { path: 'a.b', args: [1] });
    assert.deepStrictEqual(JSON.parse(await call({ ...base, op: 'classify', path: '' })), { v: 1, ok: true, kind: 'read' });
    await call({ ...base, op: 'invoke', path: 'a.b', args: [1], maxLength: 500, expect: 'read' });
    await call({ ...base, op: 'invoke', path: 'a.c', expect: 'mutation' });
    assert.deepStrictEqual(target.invoked[0], { input: { path: 'a.b', args: [1], maxLength: 500 }, readsOnly: true });
    assert.deepStrictEqual(target.invoked[1], { input: { path: 'a.c' }, readsOnly: false });
  });

  test('outcome encoding: an image becomes base64 with bytes; text is unchanged; the reply is a parsable string', async () => {
    const { call, target } = install({ [TEST_TOKEN_ENV]: TOKEN });
    target.outcome = { blocks: ['meta', 'note'], images: [{ bytes: new Uint8Array([1, 2, 3, 250]), mimeType: 'image/png' }], isError: false };
    const raw = await call({ ...base, op: 'invoke', path: 'x', expect: 'read' });
    assert.strictEqual(typeof raw, 'string');
    const reply = JSON.parse(raw);
    assert.deepStrictEqual(reply.blocks, ['meta', 'note']);
    assert.deepStrictEqual(reply.images, [{ mimeType: 'image/png', bytes: 4, data: Buffer.from([1, 2, 3, 250]).toString('base64') }]);
    assert.strictEqual(reply.isError, false);
  });

  test('over the cap returns too-large naming the size; a throwing target returns internal with the token removed', async () => {
    const { call, target } = install({ [TEST_TOKEN_ENV]: TOKEN });
    target.outcome = { blocks: ['x'.repeat(MAX_FORWARD_RESPONSE_CHARS + 10)], images: [], isError: false };
    const big = JSON.parse(await call({ ...base, op: 'invoke', path: 'x', expect: 'read' }));
    assert.strictEqual(big.code, 'too-large');
    assert.ok(/\d+(\.\d+)? MB/.test(big.message), big.message);
    target.failWith = new Error(`kaput ${TOKEN} boom`);
    const raw = await call({ ...base, op: 'invoke', path: 'x', expect: 'read' });
    const internal = JSON.parse(raw);
    assert.strictEqual(internal.code, 'internal');
    assert.ok(internal.message.includes('kaput') && !raw.includes(TOKEN));
    const classify = await call({ ...base, op: 'classify', path: 'x' });
    assert.ok(!classify.includes(TOKEN));
  });
});
