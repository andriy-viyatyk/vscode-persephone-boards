import * as assert from 'assert';
import { DebugRequestError, DebugRequestTracker } from '../../debug/debugRequests';
import { FakeTimers } from '../agent/fakeTimers';

suite('DebugRequestTracker', () => {
  test('resolves with the answer and clears the timer', async () => {
    const timers = new FakeTimers();
    const tracker = new DebugRequestTracker(timers);
    let id = 0;
    const promise = tracker.start((assigned) => (id = assigned));
    assert.strictEqual(timers.pending.size, 1);
    assert.ok(tracker.resolve(id, { ok: true, result: 42 }));
    assert.strictEqual(await promise, 42);
    assert.strictEqual(timers.pending.size, 0);
    assert.strictEqual(tracker.size, 0);
  });

  test('a page error answer rejects with its code', async () => {
    const tracker = new DebugRequestTracker(new FakeTimers());
    let id = 0;
    const promise = tracker.start((assigned) => (id = assigned));
    tracker.resolve(id, { ok: false, error: { code: 'unknown-command', message: 'no' } });
    await assert.rejects(promise, (error: DebugRequestError) => error.code === 'unknown-command');
  });

  test('times out, and a late answer is ignored', async () => {
    const timers = new FakeTimers();
    const tracker = new DebugRequestTracker(timers);
    let id = 0;
    const promise = tracker.start((assigned) => (id = assigned), 50);
    timers.fireAll();
    await assert.rejects(promise, (error: DebugRequestError) => error.code === 'timeout');
    assert.strictEqual(tracker.resolve(id, { ok: true, result: 1 }), false);
  });

  test('rejectAll rejects everything with the code; ids are distinct', async () => {
    const tracker = new DebugRequestTracker(new FakeTimers());
    const ids: number[] = [];
    const first = tracker.start((id) => ids.push(id));
    const second = tracker.start((id) => ids.push(id));
    assert.notStrictEqual(ids[0], ids[1]);
    tracker.rejectAll('page-closed');
    await assert.rejects(first, (error: DebugRequestError) => error.code === 'page-closed');
    await assert.rejects(second, (error: DebugRequestError) => error.code === 'page-closed');
    assert.strictEqual(tracker.size, 0);
  });

  test('a send that throws rejects as page-unavailable', async () => {
    const tracker = new DebugRequestTracker(new FakeTimers());
    await assert.rejects(
      tracker.start(() => {
        throw new Error('x');
      }),
      (error: DebugRequestError) => error.code === 'page-unavailable',
    );
  });
});
