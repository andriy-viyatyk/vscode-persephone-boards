import * as assert from 'assert';
import { DebugRequestError } from '../../debug/debugRequests';
import { PageCommandError } from '../../debug/pageCommandProtocol';
import {
  clickInPage,
  evalInPage,
  snapshotPage,
  typeInPage,
  waitForInPage,
  type PageRequester,
} from '../../debug/pageCommands';

class FakePage implements PageRequester {
  readonly requests: { command: string; args: unknown; timeoutMs?: number }[] = [];
  constructor(private readonly answer: (command: string) => unknown | Promise<unknown>) {}
  async request(command: string, args?: unknown, timeoutMs?: number): Promise<unknown> {
    this.requests.push({ command, args, timeoutMs });
    return this.answer(command);
  }
}

async function failure(promise: Promise<unknown>): Promise<PageCommandError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof PageCommandError, String(error));
    return error;
  }
  throw new Error('expected a failure');
}

suite('host page commands', () => {
  test('each wrapper sends its command with parsed args and the right timeout', async () => {
    const page = new FakePage((command) => {
      switch (command) {
        case 'snapshot':
          return { text: 'snapshot #1', refs: 2, truncated: false, title: 'T' };
        case 'click':
          return { ok: true, target: '<button> "Go"', matches: 1 };
        case 'type':
          return { ok: true, target: '<input>', valueLength: 3 };
        case 'waitFor':
          return { ok: true, elapsedMs: 12 };
        default:
          return { type: 'number', text: '2', truncated: false };
      }
    });
    assert.deepStrictEqual(await snapshotPage(page, { selector: '#a' }), { text: 'snapshot #1', refs: 2, truncated: false, title: 'T' });
    assert.deepStrictEqual(await clickInPage(page, 'e1'), { ok: true, target: '<button> "Go"', matches: 1 });
    assert.deepStrictEqual(await typeInPage(page, '#i', 'abc', { submit: true }), { ok: true, target: '<input>', valueLength: 3 });
    assert.deepStrictEqual(await waitForInPage(page, { text: 'x', timeoutMs: 1000 }), { ok: true, elapsedMs: 12 });
    assert.deepStrictEqual(await evalInPage(page, '1+1'), { type: 'number', text: '2', truncated: false });
    assert.deepStrictEqual(
      page.requests.map((r) => [r.command, r.timeoutMs]),
      [['snapshot', 10_000], ['click', 10_000], ['type', 10_000], ['waitFor', 3000], ['eval', 7000]],
    );
    assert.deepStrictEqual(page.requests[0].args, { selector: '#a', maxDepth: 12, maxLength: 8000 });
    assert.deepStrictEqual(page.requests[2].args, { target: '#i', text: 'abc', submit: true, clear: true });
    assert.deepStrictEqual(page.requests[4].args, { code: '1+1', timeoutMs: 5000 });
  });

  test('host timeout is the page timeout plus 2000, clamped', async () => {
    const page = new FakePage(() => ({ ok: true, elapsedMs: 0 }));
    await waitForInPage(page, { text: 'x', timeoutMs: 99_999 });
    assert.strictEqual(page.requests[0].timeoutMs, 32_000);
  });

  test('no request is sent when validation fails', async () => {
    const page = new FakePage(() => ({}));
    assert.strictEqual((await failure(clickInPage(page, ''))).code, 'invalid-params');
    assert.strictEqual((await failure(waitForInPage(page, {}))).code, 'invalid-params');
    assert.strictEqual((await failure(evalInPage(page, ''))).code, 'invalid-params');
    assert.strictEqual((await failure(typeInPage(page, 'e1', 'x', { submit: 'y' as unknown as boolean }))).code, 'invalid-params');
    assert.strictEqual(page.requests.length, 0);
  });

  test('page errors pass through; the tracker timeout becomes no-answer, the page timeout stays timeout', async () => {
    const fromPage = new FakePage(() => {
      throw new DebugRequestError('stale-ref', 'ref e1 is old', true);
    });
    const stale = await failure(clickInPage(fromPage, 'e1'));
    assert.deepStrictEqual([stale.code, stale.message], ['stale-ref', 'ref e1 is old']);
    const pageTimeout = new FakePage(() => {
      throw new DebugRequestError('timeout', 'text "x" not found after 500 ms', true);
    });
    assert.strictEqual((await failure(waitForInPage(pageTimeout, { text: 'x' }))).code, 'timeout');
    const frozen = new FakePage(() => {
      throw new DebugRequestError('timeout', 'no answer from the page within 10000 ms');
    });
    const noAnswer = await failure(snapshotPage(frozen));
    assert.strictEqual(noAnswer.code, 'no-answer');
    assert.ok(noAnswer.message.includes('10000 ms'));
    for (const code of ['page-reloaded', 'page-closed', 'page-unavailable']) {
      const gone = new FakePage(() => {
        throw new DebugRequestError(code);
      });
      assert.strictEqual((await failure(snapshotPage(gone))).code, code);
    }
  });

  test('a malformed answer is an internal error', async () => {
    assert.strictEqual((await failure(snapshotPage(new FakePage(() => 5)))).code, 'internal');
    assert.strictEqual((await failure(snapshotPage(new FakePage(() => ({ refs: 1 }))))).code, 'internal');
  });
});
