import * as assert from 'assert';
import { describeRedirect, describeResult, describeStart, describeUrl } from '../../network/fetchLog';

suite('fetchLog', () => {
  test('the query is replaced by ?..., the fragment dropped, scheme host port and path kept', () => {
    assert.strictEqual(describeUrl(new URL('https://api.example.com:8443/v1/items?key=SECRET&q=1#frag')), 'https://api.example.com:8443/v1/items?...');
    assert.strictEqual(describeUrl(new URL('https://example.com/a')), 'https://example.com/a');
    assert.ok(!describeUrl(new URL('https://example.com/a?')).includes('?'));
  });

  test('credentials never appear (a URL with credentials is refused earlier; the host string has none)', () => {
    const line = describeStart('Board', 1, 'GET', new URL('https://example.com/p?token=abc'), undefined);
    assert.ok(!/token|abc|@/.test(line));
  });

  test('a long path is cut', () => {
    const line = describeUrl(new URL(`https://example.com/${'a'.repeat(500)}`));
    assert.ok(line.length < 260);
    assert.ok(line.endsWith('...'));
  });

  test('start line names the body size only', () => {
    assert.strictEqual(describeStart('B', 3, 'POST', new URL('https://e.test/x'), 12), '[B] network #3 POST https://e.test/x (12 bytes body)');
  });

  test('result lines: status, duration, bytes and flags; a refusal shows the reason class only', () => {
    assert.strictEqual(describeResult('B', 1, { status: 200, durationMs: 12, bytes: 34, redirected: true }), '[B] network #1 200 12ms 34 bytes [redirected]');
    assert.strictEqual(describeResult('B', 2, { durationMs: 5, failure: 'timed out', timedOut: true }), '[B] network #2 failed (timed out) 5ms [timed out]');
    assert.strictEqual(describeResult('B', 3, { durationMs: 1, cancelled: true, failure: 'cancelled' }), '[B] network #3 failed (cancelled) 1ms [cancelled]');
    assert.strictEqual(describeResult('B', 4, { durationMs: 1, refusal: 'private' }), '[B] network #4 failed 1ms [refused: private]');
  });

  test('redirect hops log the host only', () => {
    assert.strictEqual(describeRedirect('B', 1, 'cdn.example.com'), '[B] network #1 redirect to cdn.example.com');
  });
});
