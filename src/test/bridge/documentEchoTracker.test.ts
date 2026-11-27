import * as assert from 'assert';
import { DocumentEchoTracker } from '../../bridge/documentEchoTracker';

suite('DocumentEchoTracker', () => {
  test('own edit is not notified', () => {
    const t = new DocumentEchoTracker();
    t.seen('a', 1);
    t.beginOwn('b');
    assert.strictEqual(t.shouldNotify('b', 2), false);
  });

  test('foreign change is notified once and the baseline advances', () => {
    const t = new DocumentEchoTracker();
    t.seen('a', 1);
    assert.strictEqual(t.shouldNotify('c', 2), true);
    assert.strictEqual(t.shouldNotify('c', 2), false);
  });

  test('first change before any read is forwarded', () => {
    assert.strictEqual(new DocumentEchoTracker().shouldNotify('x', 1), true);
  });

  test('own edit then external change is notified', () => {
    const t = new DocumentEchoTracker();
    t.seen('a', 1);
    t.beginOwn('b');
    assert.strictEqual(t.shouldNotify('b2', 3), true);
  });

  test('failed own edit restores the baseline', () => {
    const t = new DocumentEchoTracker();
    t.seen('a', 1);
    t.beginOwn('b');
    t.failedOwn();
    assert.strictEqual(t.shouldNotify('b', 2), true);
  });

  test('change and revert inside the window is not notified', () => {
    const t = new DocumentEchoTracker();
    t.seen('a', 1);
    assert.strictEqual(t.shouldNotify('a', 3), false);
  });

  test('stale version is dropped', () => {
    const t = new DocumentEchoTracker();
    t.seen('a', 5);
    assert.strictEqual(t.shouldNotify('z', 4), false);
  });

  test('seen after getText suppresses a resend', () => {
    const t = new DocumentEchoTracker();
    t.seen('a', 1);
    t.seen('b', 2);
    assert.strictEqual(t.shouldNotify('b', 2), false);
  });
});
