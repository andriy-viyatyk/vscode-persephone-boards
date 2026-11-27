import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { isNotFound, mapFsError } from '../../fs/fsErrors';

const coded = (code: string, message = `failed at C:\\secret\\x and /home/x (${code})`) => Object.assign(new Error(message), { code });

suite('fsErrors', () => {
  const table: [string, string][] = [
    ['FileNotFound', 'not-found'],
    ['ENOENT', 'not-found'],
    ['FileNotADirectory', 'wrong-type'],
    ['FileIsADirectory', 'wrong-type'],
    ['ENOTDIR', 'wrong-type'],
    ['EISDIR', 'wrong-type'],
    ['NoPermissions', 'io-error'],
    ['EACCES', 'io-error'],
    ['EPERM', 'io-error'],
    ['Unavailable', 'io-error'],
    ['ELOOP', 'io-error'],
    ['FileExists', 'io-error'],
    ['Unknown', 'io-error'],
  ];

  for (const [code, expected] of table) {
    test(`${code} maps to ${expected} without an absolute path in the message`, () => {
      const warnings: string[] = [];
      const mapped = mapFsError(coded(code), 'doc/a.md', (message) => warnings.push(message));
      assert.ok(mapped instanceof BridgeFailure);
      assert.strictEqual(mapped.code, expected);
      assert.ok(mapped.message.includes('doc/a.md'));
      assert.ok(!/secret|\/home|[A-Z]:\\/.test(mapped.message), mapped.message);
      assert.ok(warnings[0].includes('secret'), 'the original is logged');
    });
  }

  test('a BridgeFailure passes through; unexpected errors are returned unchanged (the bridge answers internal)', () => {
    const failure = new BridgeFailure('limit-exceeded', 'x');
    assert.strictEqual(mapFsError(failure, 'a'), failure);
    const odd = new Error('boom');
    assert.strictEqual(mapFsError(odd, 'a'), odd);
    assert.ok(mapFsError('text', 'a') instanceof Error);
  });

  test('isNotFound', () => {
    assert.ok(isNotFound(coded('FileNotFound')));
    assert.ok(isNotFound(coded('ENOENT')));
    assert.ok(!isNotFound(coded('EACCES')));
    assert.ok(!isNotFound(new Error('x')));
    assert.ok(!isNotFound(undefined));
  });
});
