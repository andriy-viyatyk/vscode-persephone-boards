// The session over a fake runner (no sockets): caps, ids, cancel, silent kill-all, dispose, grant backstop, proxy hint, logs.
import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { FetchFailure, refusalFailure } from '../../network/fetchErrors';
import { parseFetchRequest, type FetchRequest } from '../../network/fetchRequest';
import type { FetchResult, RunnerDeps } from '../../network/fetchRunner';
import { FetchSession, PROXY_HINT } from '../../network/fetchSession';
import { MAX_CONCURRENT_PER_PANEL } from '../../network/networkLimits';

const RESULT: FetchResult = { status: 200, statusText: 'OK', headers: { a: 'b' }, url: 'https://e.test/x', redirected: false, body: 'hi', bytes: 2, hops: 0 };

interface Pending {
  request: FetchRequest;
  deps: RunnerDeps;
  resolve(result: FetchResult): void;
  reject(error: unknown): void;
}

function setup(options: { allowed?: () => boolean; proxyHint?: () => boolean } = {}) {
  const pending: Pending[] = [];
  const messages: string[] = [];
  const session = new FetchSession({
    boardName: 'Board',
    log: { info: (m) => messages.push(m), warn: (m) => messages.push(`WARN ${m}`) },
    isAllowed: options.allowed ?? (() => true),
    userAgent: 'PersephoneBoards/test',
    proxyHint: options.proxyHint,
    run: (request, deps) =>
      new Promise<FetchResult>((resolve, reject) => {
        pending.push({ request, deps, resolve, reject });
        deps.signal?.addEventListener('abort', () => reject(new FetchFailure('io-error', 'cancelled', 'cancelled')));
      }),
  });
  const request = (id: string, url = 'https://e.test/x?secret=1', extra: Record<string, unknown> = {}) =>
    parseFetchRequest({ id, url, ...extra }, 'internet');
  return { session, pending, messages, request };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

suite('FetchSession', () => {
  test('returns the host response fields and passes mode, user agent and a signal to the runner', async () => {
    const { session, pending, request } = setup();
    const answer = session.fetch(request('a'), 'internet');
    assert.strictEqual(pending[0].deps.mode, 'internet');
    assert.strictEqual(pending[0].deps.userAgent, 'PersephoneBoards/test');
    pending[0].resolve(RESULT);
    assert.deepStrictEqual(await answer, { status: 200, statusText: 'OK', headers: { a: 'b' }, url: 'https://e.test/x', redirected: false, body: 'hi' });
  });

  test('concurrency cap and duplicate id; a finished request frees its slot', async () => {
    const { session, pending, request } = setup();
    const answers: Promise<unknown>[] = [];
    for (let i = 0; i < MAX_CONCURRENT_PER_PANEL; i++) {
      answers.push(session.fetch(request(`r${i}`), 'full'));
    }
    await assert.rejects(session.fetch(request('extra'), 'full'), (e: unknown) => e instanceof BridgeFailure && e.code === 'limit-exceeded');
    await assert.rejects(session.fetch(request('r0'), 'full'), (e: unknown) => e instanceof BridgeFailure && e.code === 'invalid-params');
    pending[0].resolve(RESULT);
    await answers[0];
    const again = session.fetch(request('extra'), 'full');
    pending[MAX_CONCURRENT_PER_PANEL].resolve(RESULT);
    await again;
    for (let i = 1; i < MAX_CONCURRENT_PER_PANEL; i++) {
      pending[i].resolve(RESULT);
    }
    await Promise.all(answers);
  });

  test('cancel(id) aborts the request: io-error cancelled; unknown id is false', async () => {
    const { session, request } = setup();
    const answer = session.fetch(request('a'), 'full');
    assert.strictEqual(session.cancel('nope'), false);
    assert.strictEqual(session.cancel('a'), true);
    await assert.rejects(answer, (e: unknown) => e instanceof BridgeFailure && e.code === 'io-error' && e.message === 'cancelled');
    assert.strictEqual(session.cancel('a'), false);
  });

  test('silent killAll (page reload): no answer, the slot and the id are free again', async () => {
    const { session, pending, request } = setup();
    let settled = false;
    void session.fetch(request('a'), 'full').then(
      () => (settled = true),
      () => (settled = true),
    );
    session.killAll('page reload', { silent: true });
    await tick();
    await tick();
    assert.strictEqual(pending[0].deps.signal?.aborted, true);
    assert.strictEqual(settled, false);
    const next = session.fetch(request('a'), 'full'); // same id on the new page
    pending[1].resolve(RESULT);
    assert.strictEqual((await next).status, 200);
  });

  test('non-silent killAll answers cancelled', async () => {
    const { session, request } = setup();
    const answer = session.fetch(request('a'), 'full');
    session.killAll('test');
    await assert.rejects(answer, (e: unknown) => e instanceof BridgeFailure && e.message === 'cancelled');
  });

  test('dispose aborts in-flight requests and refuses new ones', async () => {
    const { session, pending, request } = setup();
    void session.fetch(request('a'), 'full').catch(() => undefined);
    session.dispose();
    assert.strictEqual(pending[0].deps.signal?.aborted, true);
    await assert.rejects(session.fetch(request('b'), 'full'), (e: unknown) => e instanceof BridgeFailure && e.code === 'io-error');
  });

  test('grant checked before the request and again before the answer', async () => {
    let allowed = true;
    const { session, pending, request } = setup({ allowed: () => allowed });
    const answer = session.fetch(request('a'), 'full');
    allowed = false; // revoked mid-flight
    pending[0].resolve(RESULT);
    await assert.rejects(answer, (e: unknown) => e instanceof BridgeFailure && e.code === 'permission-denied');
    await assert.rejects(session.fetch(request('b'), 'full'), (e: unknown) => e instanceof BridgeFailure && e.code === 'permission-denied');
    assert.strictEqual(pending.length, 1, 'no request without the grant');
  });

  test('log lines contain no query, header values, body or credentials', async () => {
    const { session, pending, messages, request } = setup();
    const answer = session.fetch(
      request('a', 'https://e.test/path?apikey=SECRETKEY', { method: 'POST', body: 'BODYSECRET', headers: { authorization: 'Bearer HEADERSECRET' } }),
      'full',
    );
    pending[0].resolve(RESULT);
    await answer;
    const text = messages.join('\n');
    assert.ok(/network #1 POST https:\/\/e\.test\/path\?\.\.\. \(10 bytes body\)/.test(text), text);
    assert.ok(/network #1 200 \d+ms 2 bytes/.test(text), text);
    assert.ok(!/SECRETKEY|HEADERSECRET|BODYSECRET|authorization/i.test(text), text);
  });

  test('a refusal is logged with the reason class and reaches the board without it', async () => {
    const { session, pending, messages, request } = setup();
    const answer = session.fetch(request('a'), 'internet');
    pending[0].reject(refusalFailure('shared'));
    const error = await answer.then(
      () => undefined,
      (e: unknown) => e as BridgeFailure,
    );
    assert.strictEqual(error?.code, 'permission-denied');
    assert.ok(!/shared/.test(error!.message));
    assert.ok(messages.some((line) => line.includes('[refused: shared]')));
  });

  test('proxy hint is appended to connect-class failures only when a proxy looks configured', async () => {
    for (const [hint, expectHint] of [
      [true, true],
      [false, false],
    ] as const) {
      const { session, pending, request } = setup({ proxyHint: () => hint });
      const answer = session.fetch(request('a'), 'full');
      pending[0].reject(new FetchFailure('io-error', 'connection refused', 'connection refused'));
      const error = (await answer.then(() => undefined, (e: unknown) => e)) as BridgeFailure;
      assert.strictEqual(error.message.includes(PROXY_HINT), expectHint);
      assert.ok(error.message.startsWith('connection refused'));
    }
    const { session, pending, request } = setup({ proxyHint: () => true });
    const answer = session.fetch(request('a'), 'full');
    pending[0].reject(new FetchFailure('io-error', 'too many redirects', 'too many redirects'));
    assert.ok(!((await answer.then(() => undefined, (e: unknown) => e)) as BridgeFailure).message.includes(PROXY_HINT));
  });

  test('an unexpected error is logged at warn and passed on', async () => {
    const { session, pending, messages, request } = setup();
    const answer = session.fetch(request('a'), 'full');
    pending[0].reject(new Error('kaboom'));
    await assert.rejects(answer, /kaboom/);
    assert.ok(messages.some((line) => line.startsWith('WARN') && line.includes('kaboom')));
  });

  test('info reports mode and the caps', () => {
    const { session } = setup();
    assert.deepStrictEqual(session.info('internet'), {
      mode: 'internet',
      defaultTimeoutMs: 30_000,
      maxTimeoutMs: 120_000,
      maxResponseBytes: 4 * 1024 * 1024,
      maxRequestBodyBytes: 1024 * 1024,
      maxRedirects: 5,
      maxConcurrent: MAX_CONCURRENT_PER_PANEL,
    });
  });
});
