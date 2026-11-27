import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { checkRedirect, isRedirectStatus, schemeAllowed, type HopRequest } from '../../network/networkPolicy';

const post = (): HopRequest => ({
  method: 'POST',
  headers: { authorization: 'Bearer t', 'proxy-authorization': 'p', 'content-type': 'application/json', 'x-a': '1' },
  body: Buffer.from('{}'),
});
const url = (text: string): URL => new URL(text);

suite('networkPolicy', () => {
  test('both schemes are allowed in both modes, nothing else', () => {
    for (const mode of ['internet', 'full'] as const) {
      assert.ok(schemeAllowed(mode, 'http:'));
      assert.ok(schemeAllowed(mode, 'https:'));
      assert.ok(!schemeAllowed(mode, 'ftp:'));
      assert.ok(!schemeAllowed(mode, 'file:'));
    }
  });

  test('isRedirectStatus', () => {
    for (const status of [301, 302, 303, 307, 308]) {
      assert.ok(isRedirectStatus(status));
    }
    for (const status of [200, 300, 304, 305, 400]) {
      assert.ok(!isRedirectStatus(status));
    }
  });

  test('same-origin keeps authorization; cross-origin (host, port or scheme) drops it and proxy-authorization', () => {
    const same = checkRedirect('full', url('https://a.test/x'), url('https://a.test/y'), post(), 307);
    assert.strictEqual(same.headers.authorization, 'Bearer t');
    assert.strictEqual(same.headers['proxy-authorization'], 'p');
    for (const target of ['https://b.test/y', 'https://a.test:8443/y', 'http://a.test/y']) {
      const cross = checkRedirect('internet', url('https://a.test/x'), url(target), post(), 307);
      assert.strictEqual(cross.headers.authorization, undefined, target);
      assert.strictEqual(cross.headers['proxy-authorization'], undefined, target);
      assert.strictEqual(cross.headers['x-a'], '1');
    }
  });

  test('303 and 301/302 after POST become GET without body; 307/308 keep method and body', () => {
    for (const status of [301, 302, 303]) {
      const next = checkRedirect('full', url('https://a.test/x'), url('https://a.test/y'), post(), status);
      assert.strictEqual(next.method, 'GET');
      assert.strictEqual(next.body, undefined);
      assert.strictEqual(next.headers['content-type'], undefined);
    }
    for (const status of [307, 308]) {
      const next = checkRedirect('full', url('https://a.test/x'), url('https://a.test/y'), post(), status);
      assert.strictEqual(next.method, 'POST');
      assert.strictEqual(next.body?.toString(), '{}');
      assert.strictEqual(next.headers['content-type'], 'application/json');
    }
    const get: HopRequest = { method: 'GET', headers: {}, body: undefined };
    assert.strictEqual(checkRedirect('full', url('https://a.test/x'), url('https://a.test/y'), get, 302).method, 'GET');
    const put: HopRequest = { method: 'PUT', headers: {}, body: Buffer.from('x') };
    assert.strictEqual(checkRedirect('full', url('https://a.test/x'), url('https://a.test/y'), put, 302).method, 'PUT');
    assert.strictEqual(checkRedirect('full', url('https://a.test/x'), url('https://a.test/y'), put, 303).method, 'GET');
  });

  test('a redirect does not mutate the request', () => {
    const request = post();
    checkRedirect('full', url('https://a.test/x'), url('https://b.test/y'), request, 303);
    assert.strictEqual(request.headers.authorization, 'Bearer t');
    assert.strictEqual(request.method, 'POST');
  });

  test('a redirect to another scheme is refused', () => {
    assert.throws(
      () => checkRedirect('full', url('https://a.test/x'), url('ftp://a.test/y'), post(), 302),
      (error: unknown) => error instanceof BridgeFailure && error.code === 'permission-denied',
    );
  });
});
