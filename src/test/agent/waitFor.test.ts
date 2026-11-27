import * as assert from 'assert';
import { END_GRACE_MS, TaskRunTracker } from '../../agent/taskRunTracker';
import { waitWithTimeout } from '../../agent/waitFor';
import { FakeTimers } from './fakeTimers';

suite('waitFor and taskRunTracker', () => {
  test('waitWithTimeout returns the value, or timedOut when the timer fires first', async () => {
    const timers = new FakeTimers();
    assert.deepStrictEqual(await waitWithTimeout(Promise.resolve(5), 1000, timers), { value: 5 });
    assert.strictEqual(timers.pending.size, 0, 'timer cleared');
    const never = new Promise<number>(() => undefined);
    const waiting = waitWithTimeout(never, 1000, timers);
    timers.fireAll();
    assert.deepStrictEqual(await waiting, { timedOut: true });
    await assert.rejects(waitWithTimeout(Promise.reject(new Error('boom')), 1000, timers), /boom/);
  });

  test('TaskRunTracker: events before attach are replayed; other executions are ignored', async () => {
    const timers = new FakeTimers();
    const mine = { n: 1 };
    const other = { n: 2 };
    const tracker = new TaskRunTracker<{ n: number }>((a, b) => a === b, timers);
    tracker.event('processStart', mine);
    tracker.event('processEnd', other, 9);
    tracker.event('processEnd', mine, 3);
    tracker.attach(mine);
    timers.fireAll();
    assert.deepStrictEqual(await tracker.ended, { exitCode: 3, hadProcess: true });
  });

  test('TaskRunTracker: end event wins over the grace timer, no process means no exit code, terminate is undefined', async () => {
    const timers = new FakeTimers();
    const execution = {};
    const a = new TaskRunTracker<object>((x, y) => x === y, timers);
    a.attach(execution);
    a.event('processEnd', execution, 0);
    assert.strictEqual(timers.pending.size, 1);
    assert.strictEqual(END_GRACE_MS, 500);
    a.event('end', execution);
    assert.deepStrictEqual(await a.ended, { exitCode: 0, hadProcess: true });
    assert.strictEqual(timers.pending.size, 0);
    const custom = new TaskRunTracker<object>((x, y) => x === y, timers);
    custom.attach(execution);
    custom.event('end', execution);
    assert.deepStrictEqual(await custom.ended, { exitCode: undefined, hadProcess: false });
    const killed = new TaskRunTracker<object>((x, y) => x === y, timers);
    killed.attach(execution);
    killed.event('processStart', execution);
    killed.event('processEnd', execution, undefined);
    killed.event('end', execution);
    assert.deepStrictEqual(await killed.ended, { exitCode: undefined, hadProcess: true });
  });
});
