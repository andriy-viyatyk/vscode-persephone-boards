import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { MAX_REQUEST_BODY_BYTES, PERSEPHONE_MAX_RESPONSE_BYTES } from '../../network/networkLimits';
import { clampRedirects, clampTimeout, parsePersephoneFetchRequest } from '../../network/persephoneFetchRequest';

const parse = (init: unknown = {}, url = 'https://e.test/x', mode: 'internet' | 'full' = 'full') => parsePersephoneFetchRequest({ id: 'f1', url, init }, mode);
const message = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof BridgeFailure);
    assert.strictEqual(error.boardCode, undefined);
    return error.message;
  }
  return assert.fail('expected a failure');
};

suite('parsePersephoneFetchRequest', () => {
  test('defaults: GET, no body, 30 s, 5 redirects, the 16 MiB response cap', () => {
    const request = parse();
    assert.strictEqual(request.method, 'GET');
    assert.strictEqual(request.body, undefined);
    assert.strictEqual(request.timeoutMs, 30_000);
    assert.strictEqual(request.maxRedirects, 5);
    assert.strictEqual(request.maxBytes, PERSEPHONE_MAX_RESPONSE_BYTES);
  });

  test('method is upper-cased and whitelisted', () => {
    assert.strictEqual(parse({ method: 'post', body: 'x' }).method, 'POST');
    assert.match(message(() => parse({ method: 'TRACE' })), /^persephone\.fetch\(\): init\.method must be one of/);
    assert.match(message(() => parse({ method: 3 })), /init\.method must be a string/);
  });

  test('timeout clamps to 1..120000, anything else is the default', () => {
    assert.strictEqual(clampTimeout(500), 500);
    assert.strictEqual(clampTimeout(0), 1);
    assert.strictEqual(clampTimeout(-5), 1);
    assert.strictEqual(clampTimeout(1e9), 120_000);
    assert.strictEqual(clampTimeout(1.9), 1);
    for (const bad of ['5', undefined, null, Number.NaN, Infinity]) {
      assert.strictEqual(clampTimeout(bad), 30_000);
    }
  });

  test('maxRedirects: 0 stays, 10 clamps to 5, negative and other values give 5', () => {
    assert.strictEqual(clampRedirects(0), 0);
    assert.strictEqual(clampRedirects(2), 2);
    assert.strictEqual(clampRedirects(10), 5);
    for (const bad of [-1, 1.5, '1', undefined, null]) {
      assert.strictEqual(clampRedirects(bad), 5);
    }
    assert.strictEqual(parse({ maxRedirects: 0 }).maxRedirects, 0);
  });

  test('headers: lower-cased, refused names and bad values are plain, prefixed, named-limit messages', () => {
    assert.deepStrictEqual(parse({ headers: { 'X-A': 'b' } }).headers, { 'x-a': 'b' });
    assert.match(message(() => parse({ headers: { Host: 'x' } })), /^persephone\.fetch\(\): header "host" cannot be set.*\(VS Code limit\)\.$/);
    assert.match(message(() => parse({ headers: { 'sec-fetch-mode': 'x' } })), /cannot be set/);
    assert.match(message(() => parse({ headers: { A: 1 } })), /must be a string/);
  });

  test('body: string is utf8, base64 becomes bytes', () => {
    assert.strictEqual(parse({ method: 'POST', body: 'hé' }).body?.toString('utf8'), 'hé');
    assert.deepStrictEqual(Array.from(parse({ method: 'PUT', bodyBase64: Buffer.from([0, 255]).toString('base64') }).body ?? []), [0, 255]);
  });

  test('GET and HEAD with a body are refused; the 1 MiB request cap is kept', () => {
    assert.match(message(() => parse({ body: 'x' })), /GET requests cannot have a body/);
    assert.match(message(() => parse({ method: 'HEAD', bodyBase64: 'AA==' })), /HEAD requests cannot have a body/);
    assert.match(message(() => parse({ method: 'POST', body: 'x'.repeat(MAX_REQUEST_BODY_BYTES + 1) })), /request body is larger than 1048576 bytes \(VS Code limit\)/);
    assert.strictEqual(parse({ method: 'POST', body: 'x'.repeat(MAX_REQUEST_BODY_BYTES) }).body?.length, MAX_REQUEST_BODY_BYTES);
  });

  test('url rules', () => {
    assert.match(message(() => parsePersephoneFetchRequest({ id: 'f', url: 5 }, 'full')), /url must be a string/);
    assert.match(message(() => parse({}, 'not a url')), /not a valid absolute URL/);
    assert.match(message(() => parse({}, 'file:///etc/passwd')), /only http: and https:/);
    assert.match(message(() => parse({}, 'https://u:p@e.test/')), /credentials in the URL/);
    assert.match(message(() => parsePersephoneFetchRequest({ url: 'https://e.test/' }, 'full')), /id must be/);
    assert.match(message(() => parsePersephoneFetchRequest(null, 'full')), /payload must be an object/);
  });

  test('a missing init is an empty one', () => {
    assert.strictEqual(parsePersephoneFetchRequest({ id: 'f', url: 'https://e.test/' }, 'internet').method, 'GET');
  });
});
