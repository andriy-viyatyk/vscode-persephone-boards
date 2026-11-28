import * as assert from 'assert';
import { MAX_STATE_BYTES, assertWithinStoreLimit, serializedSize, validateStateKey, validateStateValue } from '../../bridge/jsonLimits';
import { BridgeFailure } from '../../bridge/protocol';

/** A BridgeFailure with this code and exactly Persephone's message; it carries no boardCode (the page sees a plain Error). */
const failsWith = (code: string, message: string) => (error: unknown) =>
  error instanceof BridgeFailure && error.code === code && error.message === message && error.boardCode === undefined;

function nested(depth: number): unknown {
  let value: unknown = 1;
  for (let i = 0; i < depth; i++) {
    value = [value];
  }
  return value;
}

suite('jsonLimits', () => {
  test('keys: length 256 ok, 257 and non-string rejected with Persephone messages; the empty key is allowed', () => {
    assert.strictEqual(validateStateKey('a'.repeat(256)), 'a'.repeat(256));
    assert.strictEqual(validateStateKey(''), '');
    assert.throws(() => validateStateKey('a'.repeat(257)), failsWith('limit-exceeded', 'Board storage keys cannot exceed 256 characters.'));
    assert.throws(() => validateStateKey(5), failsWith('invalid-params', 'Board storage keys must be strings.'));
    assert.throws(() => validateStateKey(undefined), failsWith('invalid-params', 'Board storage keys must be strings.'));
  });

  test('the __proto__ key stays banned (stricter than Persephone, still a plain message)', () => {
    assert.throws(() => validateStateKey('__proto__'), failsWith('invalid-params', 'Board storage key "__proto__" is not allowed.'));
  });

  test('values: JSON accepted, null is a value', () => {
    for (const value of [null, true, 0, 'x', [1, { a: [null] }], { a: { b: 'c' } }, Object.create(null)]) {
      assert.deepStrictEqual(validateStateValue(value), value);
    }
  });

  test('values: nesting of 32 levels is ok, 33 rejected', () => {
    validateStateValue(nested(32));
    assert.throws(() => validateStateValue(nested(33)), failsWith('limit-exceeded', 'Invalid board storage value: nesting cannot exceed 32 levels.'));
  });

  test('values: every non-JSON reason has Persephone\'s text', () => {
    const invalid = (reason: string) => failsWith('invalid-params', `Invalid board storage value: ${reason}.`);
    assert.throws(() => validateStateValue(undefined), invalid('only JSON values are supported'));
    assert.throws(() => validateStateValue(() => 1), invalid('only JSON values are supported'));
    assert.throws(() => validateStateValue(Symbol('x')), invalid('only JSON values are supported'));
    assert.throws(() => validateStateValue(10n), invalid('only JSON values are supported'));
    assert.throws(() => validateStateValue({ a: undefined }), invalid('only JSON values are supported'));
    assert.throws(() => validateStateValue(NaN), invalid('numbers must be finite'));
    assert.throws(() => validateStateValue(Infinity), invalid('numbers must be finite'));
    assert.throws(() => validateStateValue(new Date()), invalid('objects must be plain objects'));
    assert.throws(() => validateStateValue(new Map()), invalid('objects must be plain objects'));
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    assert.throws(() => validateStateValue(cyclic), invalid('cyclic values are not supported'));
  });

  test('values: object keys of 256 characters are ok, 257 rejected', () => {
    validateStateValue({ ['k'.repeat(256)]: 1 });
    assert.throws(() => validateStateValue({ ['k'.repeat(257)]: 1 }), failsWith('limit-exceeded', 'Invalid board storage value: object keys cannot exceed 256 characters.'));
  });

  test('store limit is measured on JSON.stringify(record, null, 2): exactly 1 MiB passes, one byte more fails', () => {
    const overhead = serializedSize({ k: '' });
    assert.strictEqual(overhead, new TextEncoder().encode('{\n  "k": ""\n}').length);
    assertWithinStoreLimit({ k: 'a'.repeat(MAX_STATE_BYTES - overhead) });
    assert.throws(
      () => assertWithinStoreLimit({ k: 'a'.repeat(MAX_STATE_BYTES - overhead + 1) }),
      failsWith('limit-exceeded', 'Board storage exceeds the 1048576-byte limit.'),
    );
  });

  test('the pretty-printed size counts UTF-8 bytes, not characters', () => {
    assert.strictEqual(serializedSize({ k: '€' }), serializedSize({ k: 'a' }) + 2);
  });
});
