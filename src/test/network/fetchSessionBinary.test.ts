// `FetchSession.fetchBinary` (US-042): shares the caps, the grant backstop, cancel and the silent kill with `fetch`.
import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { FetchFailure } from '../../network/fetchErrors';
import { parseFetchRequest } from '../../network/fetchRequest';
import type { FetchResult, RunnerDeps } from '../../network/fetchRunner';
import { FetchSession, PROXY_HINT } from '../../network/fetchSession';
import { MAX_CONCURRENT_PER_PANEL } from '../../network/networkLimits';
import type { FetchRequest } from '../../network/fetchRequest';

const RESULT: FetchResult = { status: 200, statusText: 'OK', headers: { a: 'b' }, url: 'https://e.test/x', redirected: false, body: '', raw: Buffer.from('hi'), bytes: 2, hops: 0 };

interface Pending {
  request: FetchRequest;
  deps: RunnerDeps;
  resolve(result: FetchResult): void;
  reject(error: unknown): void;
}

function setup(options: { allowed?: () => boolean; proxyHint?: () => boolean } = {}) {
  const pending: Pending[] = [];
  const session = new FetchSession({
    boardName: 'Board',
    log: { info: () => undefined, warn: () => undefined },
    isAllowed: options.allowed ?? (() => true),
    userAgent: 'PersephoneBoards/test',
    proxyHint: options.proxyHint,
    run: (request, deps) =>
      new Promise<FetchResult>((resolve, reject) => {
        pending.push({ request, deps, resolve, reject });
        deps.signal?.addEventListener('abort', () => reject(new FetchFailure('io-error', 'cancelled', 'cancelled')));
      }),
  });
  const request = (id: string) => parseFetchRequest({ id, url: 'https://e.test/x' }, 'full');
  return { session, pending, request };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

suite('FetchSession.fetchBinary', () => {
  test('returns the status, headers and raw bytes; mode and a signal reach the runner; binary mode is requested', async () => {
    const { session, pending, request } = setup();
    const answer = session.fetchBinary(request('b1'), 'full');
    assert.strictEqual(pending[0].deps.mode, 'full');
    assert.strictEqual(pending[0].deps.binary, true);
    assert.ok(pending[0].deps.signal);
    pending[0].resolve({ ...RESULT, raw: Buffer.from([0, 255]) });
    const result = await answer;
    assert.deepStrictEqual(Array.from(result.body), [0, 255]);
    assert.deepStrictEqual([result.status, result.statusText, result.headers], [200, 'OK', { a: 'b' }]);
  });

  test('applies the concurrency cap, carrying the page text', async () => {
    const { session, pending, request } = setup();
    const answers: Promise<unknown>[] = [];
    for (let i = 0; i < MAX_CONCURRENT_PER_PANEL; i++) {
      answers.push(session.fetchBinary(request(`r${i}`), 'full'));
    }
    await assert.rejects(
      session.fetchBinary(request('extra'), 'full'),
      (e: unknown) => e instanceof FetchFailure && e.detail === `Too many network requests at once (${MAX_CONCURRENT_PER_PANEL}) (VS Code limit).`,
    );
    pending.forEach((entry) => entry.resolve(RESULT));
    await Promise.all(answers);
  });

  test('a revoked grant after the run rejects permission-denied; a silent kill never answers; cancel aborts', async () => {
    let allowed = true;
    const { session, pending, request } = setup({ allowed: () => allowed });
    const revoked = session.fetchBinary(request('a'), 'full');
    allowed = false;
    pending[0].resolve(RESULT);
    await assert.rejects(revoked, (e: unknown) => e instanceof BridgeFailure && e.code === 'permission-denied');
    allowed = true;
    let settled = false;
    void session.fetchBinary(request('b'), 'full').then(
      () => (settled = true),
      () => (settled = true),
    );
    session.killAll('page reload', { silent: true });
    await tick();
    assert.strictEqual(settled, false);
    const cancelled = session.fetchBinary(request('c'), 'full');
    assert.strictEqual(session.cancel('c'), true);
    await assert.rejects(cancelled, (e: unknown) => e instanceof FetchFailure && e.failureClass === 'cancelled');
  });

  test('the proxy hint is appended to the page text of a connection failure too', async () => {
    const { session, pending, request } = setup({ proxyHint: () => true });
    const answer = session.fetchBinary(request('a'), 'full');
    pending[0].reject(new FetchFailure('io-error', 'connection failed', 'connection failed', undefined, 'connect EHOSTUNREACH'));
    await assert.rejects(answer, (e: unknown) => e instanceof FetchFailure && e.detail === `connect EHOSTUNREACH (${PROXY_HINT})`);
  });
});
