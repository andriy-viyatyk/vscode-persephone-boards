import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { FetchFailure, classifyNetworkError, refusalFailure, responseTooLarge } from '../../network/fetchErrors';
import { toPersephoneFetchFailure } from '../../network/persephoneFetchErrors';

const context = { url: 'https://e.test/p', timeoutMs: 1234 };
const DENIED = 'permission-denied: "network" is not enabled in board-manifest.json';

suite('toPersephoneFetchFailure', () => {
  test('a policy refusal and a denied grant are the network denial text', () => {
    for (const error of [refusalFailure('loopback'), new BridgeFailure('permission-denied', 'network access was revoked')]) {
      const failure = toPersephoneFetchFailure(error, context);
      assert.strictEqual(failure.message, DENIED);
      assert.strictEqual(failure.code, 'permission-denied');
      assert.strictEqual(failure.boardCode, undefined);
    }
  });

  test('our own timeout is Request timeout [<ms>ms]: <url>; a connect timeout keeps its raw text', () => {
    assert.strictEqual(toPersephoneFetchFailure(new FetchFailure('io-error', 'timed out', 'timed out'), context).message, 'Request timeout [1234ms]: https://e.test/p');
    const connect = classifyNetworkError(Object.assign(new Error('connect ETIMEDOUT 10.0.0.1:80'), { code: 'ETIMEDOUT' }));
    assert.strictEqual(toPersephoneFetchFailure(connect, context).message, 'connect ETIMEDOUT 10.0.0.1:80');
  });

  test('limits carry their named texts', () => {
    assert.strictEqual(
      toPersephoneFetchFailure(responseTooLarge(16777216), context).message,
      'Response body is larger than 16777216 bytes (VS Code limit).',
    );
    assert.strictEqual(
      toPersephoneFetchFailure(new FetchFailure('io-error', 'too many redirects', 'too many redirects', undefined, 'Too many redirects'), context).message,
      'Too many redirects',
    );
  });

  test('a network error is the raw Node message (an AggregateError falls back to its first entry)', () => {
    const refused = classifyNetworkError(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9'), { code: 'ECONNREFUSED' }));
    assert.strictEqual(refused.message, 'connection refused', 'the fixed class text stays for network.fetch and the log');
    assert.strictEqual(toPersephoneFetchFailure(refused, context).message, 'connect ECONNREFUSED 127.0.0.1:9');
    const aggregate = Object.assign(new Error(''), { code: 'ECONNREFUSED', errors: [new Error('connect ECONNREFUSED ::1:9')] });
    assert.strictEqual(toPersephoneFetchFailure(classifyNetworkError(aggregate), context).message, 'connect ECONNREFUSED ::1:9');
  });

  test('anything else keeps its message; an unknown throw is generic', () => {
    assert.strictEqual(toPersephoneFetchFailure(new BridgeFailure('io-error', 'the board panel is closing'), context).message, 'the board panel is closing');
    assert.strictEqual(toPersephoneFetchFailure(new TypeError('boom'), context).message, 'Network request failed.');
  });
});
