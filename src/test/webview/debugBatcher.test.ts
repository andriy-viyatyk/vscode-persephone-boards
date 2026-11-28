import * as assert from 'assert';
import type { WireEntry } from '../../debug/debugProtocol';
import { BUCKET_CAPACITY, DebugBatcher, FLUSH_DELAY_MS, QUEUE_CAP, type BatchMessage, type DebugTimers } from '../../webview/debugBatcher';

class Clock implements DebugTimers {
  now = 1000;
  private next = 1;
  readonly timers = new Map<number, { cb: () => void; ms: number }>();
  setTimeout(cb: () => void, ms: number): unknown {
    const handle = this.next++;
    this.timers.set(handle, { cb, ms });
    return handle;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  fire(): void {
    const all = [...this.timers.values()];
    this.timers.clear();
    all.forEach((timer) => timer.cb());
  }
  get delays(): number[] {
    return [...this.timers.values()].map((timer) => timer.ms);
  }
}

const entry = (text: string, extra: Partial<WireEntry> = {}): WireEntry => ({ t: 1, kind: 'console', level: 'log', text, ...extra });

function setup() {
  const clock = new Clock();
  const sent: BatchMessage[] = [];
  const batcher = new DebugBatcher({ timers: clock, now: () => clock.now, send: (batch) => sent.push(batch) });
  return { clock, sent, batcher };
}

suite('DebugBatcher', () => {
  test('flushes 100 ms after the first queued entry', () => {
    const { clock, sent, batcher } = setup();
    batcher.add(entry('a'));
    batcher.add(entry('b'));
    assert.deepStrictEqual(clock.delays, [FLUSH_DELAY_MS]);
    assert.strictEqual(sent.length, 0);
    clock.fire();
    assert.deepStrictEqual(sent[0].entries.map((e) => e.text), ['a', 'b']);
    assert.strictEqual(clock.timers.size, 0);
  });

  test('an error entry flushes with a 0 ms timer, replacing the pending one', () => {
    const { clock, sent, batcher } = setup();
    batcher.add(entry('a'));
    batcher.add(entry('boom', { kind: 'error', level: 'error' }));
    assert.deepStrictEqual(clock.delays, [0]);
    clock.fire();
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].entries.length, 2);
  });

  test('coalesces a duplicate of the last unsent entry', () => {
    const { clock, sent, batcher } = setup();
    for (let i = 0; i < 1000; i++) {
      batcher.add(entry('spam'));
    }
    batcher.add(entry('other'));
    batcher.add(entry('spam'));
    clock.fire();
    assert.deepStrictEqual(sent[0].entries.map((e) => [e.text, e.repeat]), [['spam', 1000], ['other', undefined], ['spam', undefined]]);
    batcher.add(entry('spam'));
    clock.fire();
    assert.strictEqual(sent[1].entries[0].repeat, undefined);
  });

  test('splits at 50 entries per message and flushes the rest on the next tick', () => {
    const { clock, sent, batcher } = setup();
    for (let i = 0; i < 120; i++) {
      batcher.add(entry(`m${i}`));
    }
    clock.fire();
    assert.strictEqual(sent[0].entries.length, 50);
    clock.fire();
    assert.strictEqual(sent[1].entries.length, 50);
    clock.fire();
    assert.strictEqual(sent[2].entries.length, 20);
    assert.strictEqual(clock.timers.size, 0);
  });

  test('splits at about 64 KB of text', () => {
    const { clock, sent, batcher } = setup();
    for (let i = 0; i < 40; i++) {
      batcher.add(entry(`${i}:${'x'.repeat(3998)}`));
    }
    clock.fire();
    assert.ok(sent[0].entries.length < 40 && sent[0].entries.length >= 15);
    assert.ok(sent[0].entries.reduce((sum, e) => sum + e.text.length, 0) <= 64 * 1024);
  });

  test('the bucket refuses past capacity, reports suppressed with a synthetic warn, and recovers', () => {
    const { clock, sent, batcher } = setup();
    for (let i = 0; i < BUCKET_CAPACITY + 50; i++) {
      batcher.add(entry(`unique-${i}`));
    }
    batcher.flushNow();
    const all = sent.flatMap((batch) => batch.entries);
    assert.strictEqual(all.filter((e) => e.text.startsWith('unique-')).length, BUCKET_CAPACITY);
    assert.strictEqual(sent.reduce((sum, batch) => sum + (batch.suppressed ?? 0), 0), 50);
    assert.ok(all.some((e) => e.level === 'warn' && e.text === '50 messages suppressed by the rate limit'));
    clock.now += 1000; // 100 tokens come back
    sent.length = 0;
    for (let i = 0; i < 100; i++) {
      batcher.add(entry(`again-${i}`));
    }
    batcher.flushNow();
    assert.strictEqual(sent.flatMap((batch) => batch.entries).filter((e) => e.text.startsWith('again-')).length, 100);
  });

  test('the queue is capped', () => {
    const { clock, sent, batcher } = setup();
    // Time moves with every add so the bucket never limits, only the queue cap does.
    for (let i = 0; i < QUEUE_CAP + 10; i++) {
      clock.now += 100;
      batcher.add(entry(`q${i}`));
    }
    batcher.flushNow();
    assert.strictEqual(sent.flatMap((batch) => batch.entries).filter((e) => e.text.startsWith('q')).length, QUEUE_CAP);
    assert.strictEqual(sent.reduce((sum, batch) => sum + (batch.suppressed ?? 0), 0), 10);
  });

  test('flushNow sends everything and cancels the timer', () => {
    const { clock, sent, batcher } = setup();
    for (let i = 0; i < 70; i++) {
      batcher.add(entry(`m${i}`));
    }
    batcher.flushNow();
    assert.strictEqual(sent.reduce((sum, batch) => sum + batch.entries.length, 0), 70);
    assert.strictEqual(clock.timers.size, 0);
    batcher.flushNow();
    assert.strictEqual(sent.length, 2);
  });

  test('a resource entry for a URL a csp entry already named is dropped, in either order', () => {
    const { clock, sent, batcher } = setup();
    batcher.add(entry('Blocked by script-src-elem: https://x.invalid/a.js (policy: script-src)', { kind: 'csp', level: 'error' }), 'https://x.invalid/a.js');
    batcher.add(entry('<script src=https://x.invalid/a.js>', { kind: 'resource', level: 'error' }), 'https://x.invalid/a.js');
    batcher.add(entry('<img src=missing.png>', { kind: 'resource', level: 'error' }), 'missing.png');
    clock.fire();
    assert.deepStrictEqual(sent[0].entries.map((e) => e.kind), ['csp', 'resource']);
    const second = setup();
    second.batcher.add(entry('<script src=https://y.invalid/b.js>', { kind: 'resource', level: 'error' }), 'https://y.invalid/b.js');
    second.batcher.add(entry('Blocked by script-src: https://y.invalid/b.js (policy: x)', { kind: 'csp', level: 'error' }), 'https://y.invalid/b.js');
    second.clock.fire();
    assert.deepStrictEqual(second.sent[0].entries.map((e) => e.kind), ['csp']);
  });
});
