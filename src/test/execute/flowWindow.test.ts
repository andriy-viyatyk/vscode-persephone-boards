import * as assert from 'assert';
import { FlowWindow } from '../../execute/flowWindow';

function make(high = 100, low = 40) {
  const calls: string[] = [];
  const window = new FlowWindow({ pause: () => calls.push('pause'), resume: () => calls.push('resume') }, high, low);
  return { window, calls };
}

suite('FlowWindow', () => {
  test('pauses above the high mark, resumes below the low mark', () => {
    const { window, calls } = make();
    window.posted(100);
    assert.deepStrictEqual(calls, []);
    window.posted(1);
    assert.deepStrictEqual(calls, ['pause']);
    window.acknowledged(30);
    assert.strictEqual(window.bytesInFlight, 71);
    assert.deepStrictEqual(calls, ['pause']);
    window.acknowledged(31);
    assert.strictEqual(window.bytesInFlight, 40);
    assert.deepStrictEqual(calls, ['pause']); // 40 is not below 40
    window.acknowledged(1);
    assert.deepStrictEqual(calls, ['pause', 'resume']);
  });

  test('pauses once per crossing', () => {
    const { window, calls } = make();
    window.posted(150);
    window.posted(150);
    assert.deepStrictEqual(calls, ['pause']);
    window.acknowledged(300);
    assert.deepStrictEqual(calls, ['pause', 'resume']);
    window.posted(101);
    assert.deepStrictEqual(calls, ['pause', 'resume', 'pause']);
  });

  test('a page cannot drive the counter negative or send garbage', () => {
    const { window, calls } = make();
    window.acknowledged(50);
    window.acknowledged(Number.NaN);
    window.acknowledged(-5);
    window.acknowledged(Infinity);
    assert.strictEqual(window.bytesInFlight, 0);
    window.posted(10);
    window.acknowledged(1_000_000);
    assert.strictEqual(window.bytesInFlight, 0);
    assert.deepStrictEqual(calls, []);
  });

  test('release resumes a paused producer and ignores later bytes and acknowledgements', () => {
    const { window, calls } = make();
    window.posted(150);
    assert.deepStrictEqual(calls, ['pause']);
    window.release();
    assert.deepStrictEqual(calls, ['pause', 'resume']);
    assert.strictEqual(window.isPaused, false);
    window.posted(10_000);
    window.acknowledged(10);
    assert.strictEqual(window.bytesInFlight, 0);
    assert.deepStrictEqual(calls, ['pause', 'resume'], 'a released window never pauses again');
  });

  test('release of an unpaused window resumes nothing', () => {
    const { window, calls } = make();
    window.posted(10);
    window.release();
    assert.deepStrictEqual(calls, []);
  });
});
