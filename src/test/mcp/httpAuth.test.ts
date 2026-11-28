import * as assert from 'assert';
import { checkRequest, type AuthRequest } from '../../mcp/httpAuth';

const server = { token: 'a'.repeat(64), port: 51234 };

function request(overrides: { method?: string; url?: string; headers?: Record<string, string> } = {}): AuthRequest {
  return {
    method: overrides.method ?? 'POST',
    url: overrides.url ?? '/mcp',
    headers: { host: '127.0.0.1:51234', authorization: `Bearer ${server.token}`, ...overrides.headers },
  };
}

function status(req: AuthRequest): number | 'ok' {
  const result = checkRequest(req, server);
  return result.ok ? 'ok' : result.status;
}

suite('httpAuth', () => {
  test('the right token passes', () => {
    assert.strictEqual(status(request()), 'ok');
  });

  test('no token, a wrong token and a prefix of the token are 401', () => {
    assert.strictEqual(status({ method: 'POST', url: '/mcp', headers: { host: '127.0.0.1:51234' } }), 401);
    assert.strictEqual(status(request({ headers: { authorization: 'Bearer wrong' } })), 401);
    assert.strictEqual(status(request({ headers: { authorization: `Bearer ${server.token.slice(0, 10)}` } })), 401);
    const denied = checkRequest(request({ headers: { authorization: 'Bearer wrong' } }), server);
    assert.ok(!denied.ok && denied.headers?.['WWW-Authenticate'] === 'Bearer');
  });

  test('a foreign host, or the right host with another port, is 403', () => {
    assert.strictEqual(status(request({ headers: { host: 'evil.com' } })), 403);
    assert.strictEqual(status(request({ headers: { host: '127.0.0.1:1' } })), 403);
    assert.strictEqual(status(request({ headers: { host: 'localhost:51234' } })), 'ok');
  });

  test('origin: a foreign one is 403, localhost is fine, none is fine', () => {
    assert.strictEqual(status(request({ headers: { origin: 'http://evil.com' } })), 403);
    assert.strictEqual(status(request({ headers: { origin: 'http://localhost:3000' } })), 'ok');
    assert.strictEqual(status(request({ headers: { origin: 'not a url' } })), 403);
  });

  test('another path is 404 and GET is 405 with Allow', () => {
    assert.strictEqual(status(request({ url: '/x' })), 404);
    assert.strictEqual(status(request({ method: 'GET' })), 405);
    const get = checkRequest(request({ method: 'GET' }), server);
    assert.ok(!get.ok && get.headers?.Allow === 'POST');
  });

  test('an unsupported protocol version is 400, an absent or supported one is fine', () => {
    assert.strictEqual(status(request({ headers: { 'mcp-protocol-version': '1999-01-01' } })), 400);
    assert.strictEqual(status(request({ headers: { 'mcp-protocol-version': '2025-06-18' } })), 'ok');
    assert.strictEqual(status(request()), 'ok');
  });
});
