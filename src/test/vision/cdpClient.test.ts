import * as assert from 'assert';
import { CdpClient, CdpClosedError, CdpError, CdpTimeoutError, type CdpSocket, type Clock } from '../../vision/cdpClient';

class FakeSocket implements CdpSocket {
  readonly sent: Array<Record<string, unknown>> = [];
  closeCalls = 0;
  private message: (data: string) => void = () => undefined;
  private closeCb: () => void = () => undefined;
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    this.closeCalls++;
    this.closeCb();
  }
  onMessage(callback: (data: string) => void): void {
    this.message = callback;
  }
  onClose(callback: () => void): void {
    this.closeCb = callback;
  }
  onError(): void {}
  receive(value: unknown): void {
    this.message(typeof value === 'string' ? value : JSON.stringify(value));
  }
  remoteClose(): void {
    this.closeCb();
  }
}

class FakeClock implements Clock {
  private next = 1;
  readonly timers = new Map<number, { callback: () => void; ms: number }>();
  setTimeout(callback: () => void, ms: number): unknown {
    const handle = this.next++;
    this.timers.set(handle, { callback, ms });
    return handle;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  /** Fire the timers with this delay. */
  fire(ms: number): void {
    for (const [handle, timer] of [...this.timers]) {
      if (timer.ms === ms) {
        this.timers.delete(handle);
        timer.callback();
      }
    }
  }
}

async function connected(requestTimeoutMs = 10_000) {
  const socket = new FakeSocket();
  const clock = new FakeClock();
  const client = await CdpClient.connect('ws://x', { socketFactory: async () => socket, clock, requestTimeoutMs });
  return { socket, clock, client };
}

suite('cdpClient', () => {
  test('ids increment from 1 and responses resolve the right promise out of order', async () => {
    const { socket, client } = await connected();
    const first = client.send('A.one', { x: 1 });
    const second = client.send('B.two');
    assert.deepStrictEqual(socket.sent.map((message) => message.id), [1, 2]);
    assert.deepStrictEqual(socket.sent[0].params, { x: 1 });
    socket.receive({ id: 2, result: { value: 'second' } });
    socket.receive({ id: 1, result: { value: 'first' } });
    assert.deepStrictEqual(await first, { value: 'first' });
    assert.deepStrictEqual(await second, { value: 'second' });
  });

  test('a CDP error response rejects with code and message', async () => {
    const { socket, client } = await connected();
    const promise = client.send('Page.nope');
    socket.receive({ id: 1, error: { code: -32601, message: 'not found' } });
    await assert.rejects(promise, (error: unknown) => error instanceof CdpError && error.code === -32601 && error.message.includes('not found') && error.message.includes('Page.nope'));
  });

  test('a request timeout rejects naming the method and clears the pending entry', async () => {
    const { socket, clock, client } = await connected(500);
    const promise = client.send('Slow.method');
    clock.fire(500);
    await assert.rejects(promise, (error: unknown) => error instanceof CdpTimeoutError && error.message.includes('Slow.method'));
    // the late answer is ignored
    socket.receive({ id: 1, result: {} });
    assert.strictEqual(client.ignoredMessages, 1);
    assert.strictEqual(clock.timers.size, 0);
  });

  test('socket close rejects all pending requests and fires onClose; close() is idempotent', async () => {
    const { socket, client } = await connected();
    let closed = 0;
    client.onClose(() => closed++);
    const one = client.send('A.a');
    const two = client.send('B.b');
    socket.remoteClose();
    await assert.rejects(one, CdpClosedError);
    await assert.rejects(two, CdpClosedError);
    assert.strictEqual(closed, 1);
    assert.strictEqual(client.closed, true);
    client.close();
    client.close();
    assert.strictEqual(closed, 1);
    await assert.rejects(client.send('C.c'), CdpClosedError);
  });

  test('double close() closes the socket once', async () => {
    const { socket, client } = await connected();
    client.close();
    client.close();
    assert.strictEqual(socket.closeCalls, 1);
  });

  test('events dispatch by method and by sessionId; a disposer stops delivery', async () => {
    const { socket, client } = await connected();
    const browser: unknown[] = [];
    const inSession: unknown[] = [];
    const disposeBrowser = client.on('Page.loaded', (params) => browser.push(params));
    client.on('Page.loaded', (params) => inSession.push(params), { sessionId: 's1' });
    socket.receive({ method: 'Page.loaded', params: { n: 1 } });
    socket.receive({ method: 'Page.loaded', params: { n: 2 }, sessionId: 's1' });
    socket.receive({ method: 'Other.event', params: { n: 3 } });
    assert.deepStrictEqual(browser, [{ n: 1 }]);
    assert.deepStrictEqual(inSession, [{ n: 2 }]);
    disposeBrowser();
    socket.receive({ method: 'Page.loaded', params: { n: 4 } });
    assert.strictEqual(browser.length, 1);
  });

  test('waitForEvent honours the predicate and the timeout', async () => {
    const { socket, clock, client } = await connected();
    const matched = client.waitForEvent('E.x', (params) => (params as { ok?: boolean }).ok === true, { timeoutMs: 300 });
    socket.receive({ method: 'E.x', params: { ok: false } });
    socket.receive({ method: 'E.x', params: { ok: true } });
    assert.deepStrictEqual(await matched, { ok: true });
    assert.strictEqual(clock.timers.size, 0);
    const timedOut = client.waitForEvent('E.never', undefined, { timeoutMs: 300 });
    clock.fire(300);
    await assert.rejects(timedOut, CdpTimeoutError);
  });

  test('attach sends Target.attachToTarget with flatten and builds a session that adds sessionId', async () => {
    const { socket, client } = await connected();
    const attaching = client.attach('T1');
    assert.strictEqual(socket.sent[0].method, 'Target.attachToTarget');
    assert.deepStrictEqual(socket.sent[0].params, { targetId: 'T1', flatten: true });
    socket.receive({ id: 1, result: { sessionId: 'S1' } });
    const session = await attaching;
    assert.strictEqual(session.sessionId, 'S1');
    const call = session.send('Runtime.evaluate', { expression: '1' });
    assert.strictEqual(socket.sent[1].sessionId, 'S1');
    socket.receive({ id: 2, result: { v: 1 }, sessionId: 'S1' });
    assert.deepStrictEqual(await call, { v: 1 });
  });

  test('Target.detachedFromTarget rejects that session\'s pending requests only', async () => {
    const { socket, client } = await connected();
    const attaching = client.attach('T1');
    socket.receive({ id: 1, result: { sessionId: 'S1' } });
    const session = await attaching;
    const inSession = session.send('A.a');
    const inBrowser = client.send('B.b');
    socket.receive({ method: 'Target.detachedFromTarget', params: { sessionId: 'S1' } });
    await assert.rejects(inSession, CdpClosedError);
    await assert.rejects(session.send('A.again'), CdpClosedError);
    socket.receive({ id: 3, result: { fine: true } });
    assert.deepStrictEqual(await inBrowser, { fine: true });
  });

  test('Target.targetDestroyed ends the session of that target', async () => {
    const { socket, client } = await connected();
    const attaching = client.attach('T1');
    socket.receive({ id: 1, result: { sessionId: 'S1' } });
    const session = await attaching;
    const pending = session.waitForEvent('X.y', undefined, { timeoutMs: 1000 });
    socket.receive({ method: 'Target.targetDestroyed', params: { targetId: 'T1' } });
    await assert.rejects(pending, CdpClosedError);
  });

  test('malformed JSON and unknown ids are ignored, never thrown', async () => {
    const { socket, client } = await connected();
    socket.receive('{not json');
    socket.receive({ id: 99, result: {} });
    socket.receive(null);
    assert.strictEqual(client.ignoredMessages, 3);
  });

  test('a connect timeout rejects and closes a socket that opens late', async () => {
    const socket = new FakeSocket();
    const clock = new FakeClock();
    let open: (socket: CdpSocket) => void = () => undefined;
    const connecting = CdpClient.connect('ws://slow', {
      socketFactory: () => new Promise<CdpSocket>((resolve) => (open = resolve)),
      clock,
      connectTimeoutMs: 200,
    });
    clock.fire(200);
    await assert.rejects(connecting, CdpTimeoutError);
    open(socket);
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(socket.closeCalls, 1);
  });
});
