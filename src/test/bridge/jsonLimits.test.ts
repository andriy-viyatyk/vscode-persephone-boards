import * as assert from 'assert';
import { MAX_STATE_BYTES, assertWithinStoreLimit, validateStateKey, validateStateValue } from '../../bridge/jsonLimits';
import { BridgeFailure } from '../../bridge/protocol';

const failsWith = (code: string) => (error: unknown) => error instanceof BridgeFailure && error.code === code;

function nested(depth: number): unknown {
  let value: unknown = 1;
  for (let i = 0; i < depth; i++) {
    value = [value];
  }
  return value;
}

suite('jsonLimits', () => {
  test('keys: length 256 ok, 257 and empty and non-string rejected', () => {
    assert.strictEqual(validateStateKey('a'.repeat(256)), 'a'.repeat(256));
    assert.throws(() => validateStateKey('a'.repeat(257)), failsWith('limit-exceeded'));
    assert.throws(() => validateStateKey(''), failsWith('invalid-params'));
    assert.throws(() => validateStateKey(5), failsWith('invalid-params'));
    assert.throws(() => validateStateKey(undefined), failsWith('invalid-params'));
    assert.throws(() => validateStateKey('__proto__'), failsWith('invalid-params'));
  });

  test('values: JSON accepted, null is a value', () => {
    for (const value of [null, true, 0, 'x', [1, { a: [null] }], { a: { b: 'c' } }]) {
      assert.deepStrictEqual(validateStateValue(value), value);
    }
  });

  test('values: depth 32 ok, 33 rejected', () => {
    validateStateValue(nested(32));
    assert.throws(() => validateStateValue(nested(33)), failsWith('limit-exceeded'));
  });

  test('values: non-JSON and cycles rejected', () => {
    assert.throws(() => validateStateValue(undefined), failsWith('invalid-params'));
    assert.throws(() => validateStateValue(() => 1), failsWith('invalid-params'));
    assert.throws(() => validateStateValue(Symbol('x')), failsWith('invalid-params'));
    assert.throws(() => validateStateValue(10n), failsWith('invalid-params'));
    assert.throws(() => validateStateValue(NaN), failsWith('invalid-params'));
    assert.throws(() => validateStateValue(Infinity), failsWith('invalid-params'));
    assert.throws(() => validateStateValue({ a: undefined }), failsWith('invalid-params'));
    assert.throws(() => validateStateValue(new Date()), failsWith('invalid-params'));
    assert.throws(() => validateStateValue(new Map()), failsWith('invalid-params'));
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    assert.throws(() => validateStateValue(cyclic), failsWith('invalid-params'));
  });

  test('store limit: exactly 1 MiB passes, one byte more fails', () => {
    // JSON of {"k":"..."} adds 8 bytes around the string.
    const fits = { k: 'a'.repeat(MAX_STATE_BYTES - 8) };
    assertWithinStoreLimit(fits);
    assert.throws(() => assertWithinStoreLimit({ k: 'a'.repeat(MAX_STATE_BYTES - 7) }), failsWith('limit-exceeded'));
  });
});
