import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { classifyAddress } from '../../network/addressClass';
import { parseFetchRequest } from '../../network/fetchRequest';
import { MAX_REQUEST_BODY_BYTES, MAX_RESPONSE_BYTES, MAX_TIMEOUT_MS } from '../../network/networkLimits';

function invalid(params: unknown, mode: 'internet' | 'full' = 'internet', match?: RegExp): void {
  assert.throws(
    () => parseFetchRequest(params, mode),
    (error: unknown) => error instanceof BridgeFailure && error.code === 'invalid-params' && (!match || match.test(error.message)),
    JSON.stringify(params),
  );
}

const ok = (extra: Record<string, unknown> = {}) => ({ id: 'n1', url: 'https://example.com/a?b=1', ...extra });

suite('parseFetchRequest', () => {
  test('defaults', () => {
    const request = parseFetchRequest(ok(), 'internet');
    assert.strictEqual(request.method, 'GET');
    assert.strictEqual(request.url.href, 'https://example.com/a?b=1');
    assert.strictEqual(request.timeoutMs, 30_000);
    assert.strictEqual(request.maxBytes, MAX_RESPONSE_BYTES);
    assert.deepStrictEqual(request.headers, {});
    assert.strictEqual(request.body, undefined);
  });

  test('schemes: only http and https, in both modes', () => {
    for (const url of ['ftp://example.com/', 'file:///etc/passwd', 'data:text/plain,hi', 'javascript:alert(1)', 'ws://example.com/', 'example.com', '/relative']) {
      invalid(ok({ url }), 'internet');
      invalid(ok({ url }), 'full');
    }
    for (const mode of ['internet', 'full'] as const) {
      assert.strictEqual(parseFetchRequest(ok({ url: 'http://example.com/' }), mode).url.protocol, 'http:');
      assert.strictEqual(parseFetchRequest(ok({ url: 'https://example.com/' }), mode).url.protocol, 'https:');
    }
  });

  test('credentials in the URL are refused', () => {
    invalid(ok({ url: 'https://user:pw@example.com/' }), 'internet', /credentials/);
    invalid(ok({ url: 'https://user@example.com/' }));
  });

  test('URL normalisation reaches the classifier as loopback', () => {
    for (const url of ['http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://127.1/', 'http://017700000001/']) {
      const host = parseFetchRequest(ok({ url }), 'full').url.hostname;
      const bare = host.startsWith('[') ? host.slice(1, -1) : host;
      assert.strictEqual(classifyAddress(bare), 'loopback', url);
    }
    // a trailing dot stays a name, which the checked lookup resolves and refuses
    assert.strictEqual(parseFetchRequest(ok({ url: 'http://localhost./' }), 'internet').url.hostname, 'localhost.');
  });

  test('method allowlist and case', () => {
    assert.strictEqual(parseFetchRequest(ok({ method: 'post' }), 'full').method, 'POST');
    for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      assert.strictEqual(parseFetchRequest(ok({ method }), 'full').method, method);
    }
    for (const method of ['CONNECT', 'TRACE', 'FOO', '', 5]) {
      invalid(ok({ method }));
    }
  });

  test('forbidden headers are refused and named, including the sec- prefix', () => {
    for (const name of [
      'Host', 'Content-Length', 'Connection', 'Transfer-Encoding', 'TE', 'Trailer', 'Upgrade', 'Expect', 'Keep-Alive',
      'Proxy-Authorization', 'Proxy-Connection', 'Accept-Encoding', 'Cookie', 'Cookie2', 'Origin', 'Referer', 'Date',
      'Sec-Fetch-Mode', 'sec-anything',
    ]) {
      invalid(ok({ headers: { [name]: 'x' } }), 'internet', new RegExp(`"${name.toLowerCase()}"`));
    }
  });

  test('authorization, user-agent and custom headers pass, names are lower-cased', () => {
    const request = parseFetchRequest(ok({ headers: { Authorization: 'Bearer t', 'User-Agent': 'mine', 'X-Custom': 'v' } }), 'internet');
    assert.deepStrictEqual(request.headers, { authorization: 'Bearer t', 'user-agent': 'mine', 'x-custom': 'v' });
  });

  test('header grammar: bad names, CR/LF/NUL, long values, non-strings, duplicates by case, too many', () => {
    invalid(ok({ headers: { 'bad name': 'x' } }));
    invalid(ok({ headers: { 'x-a': 'one\r\nInjected: yes' } }));
    invalid(ok({ headers: { 'x-a': 'one\ntwo' } }));
    invalid(ok({ headers: { 'x-a': 'one\0two' } }));
    invalid(ok({ headers: { 'x-a': 'x'.repeat(8193) } }));
    invalid(ok({ headers: { 'x-a': 5 } }));
    invalid(ok({ headers: { 'X-A': '1', 'x-a': '2' } }), 'internet', /twice/);
    invalid(ok({ headers: ['x'] }));
    const many: Record<string, string> = {};
    for (let i = 0; i < 65; i++) {
      many[`x-h${i}`] = 'v';
    }
    invalid(ok({ headers: many }));
  });

  test('body: refused for GET and HEAD, string only, capped in bytes (multi-byte)', () => {
    invalid(ok({ body: 'x' }));
    invalid(ok({ method: 'HEAD', body: 'x' }));
    invalid(ok({ method: 'POST', body: { a: 1 } }));
    assert.strictEqual(parseFetchRequest(ok({ method: 'POST', body: 'héllo' }), 'full').body?.length, 6);
    parseFetchRequest(ok({ method: 'POST', body: 'x'.repeat(MAX_REQUEST_BODY_BYTES) }), 'full');
    invalid(ok({ method: 'POST', body: 'x'.repeat(MAX_REQUEST_BODY_BYTES + 1) }));
    // fewer characters than the cap, more bytes
    invalid(ok({ method: 'POST', body: 'é'.repeat(MAX_REQUEST_BODY_BYTES / 2 + 1) }));
  });

  test('timeoutMs and maxBytes bounds; maxBytes may only lower the cap', () => {
    assert.strictEqual(parseFetchRequest(ok({ timeoutMs: MAX_TIMEOUT_MS, maxBytes: 10 }), 'full').maxBytes, 10);
    for (const value of [0, -1, 1.5, MAX_TIMEOUT_MS + 1, '5', NaN]) {
      invalid(ok({ timeoutMs: value }));
    }
    for (const value of [0, -1, 1.5, MAX_RESPONSE_BYTES + 1, '5']) {
      invalid(ok({ maxBytes: value }));
    }
  });

  test('id, url and params shape', () => {
    invalid(null);
    invalid([]);
    invalid({ url: 'https://example.com/' });
    invalid({ id: '', url: 'https://example.com/' });
    invalid({ id: 'x'.repeat(65), url: 'https://example.com/' });
    invalid({ id: 'n1' });
    invalid({ id: 'n1', url: 'https://example.com/' + 'a'.repeat(9000) });
  });
});
