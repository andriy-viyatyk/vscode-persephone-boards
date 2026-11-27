import * as assert from 'assert';
import { OutputBatcher, StreamCapture, type BatcherTimers } from '../../execute/streamCapture';

const bytes = (...values: number[]) => Uint8Array.from(values);

suite('stream capture', () => {
  test('a 3-byte and a 4-byte character split across chunks decode correctly', () => {
    const euro = Buffer.from('€'); // 3 bytes
    const grin = Buffer.from('\u{1F600}'); // 4 bytes
    const capture = new StreamCapture(1000);
    let text = capture.push(euro.subarray(0, 1));
    assert.strictEqual(text, '');
    text += capture.push(euro.subarray(1));
    text += capture.push(grin.subarray(0, 2));
    text += capture.push(grin.subarray(2, 3));
    text += capture.push(grin.subarray(3));
    text += capture.end();
    assert.strictEqual(text, '€\u{1F600}');
    assert.strictEqual(capture.bytes, 7);
    assert.strictEqual(capture.truncated, false);
  });

  test('invalid bytes become U+FFFD', () => {
    const capture = new StreamCapture(1000);
    assert.strictEqual(capture.push(bytes(0x61, 0xff, 0x62)) + capture.end(), 'a�b');
    const half = new StreamCapture(1000);
    assert.strictEqual(half.push(bytes(0xe2, 0x82)) + half.end(), '�');
  });

  test('cap exactly at the limit is not truncated; beyond it is, later chunks are counted and dropped', () => {
    const exact = new StreamCapture(4);
    assert.strictEqual(exact.push(Buffer.from('abcd')), 'abcd');
    assert.strictEqual(exact.truncated, false);
    assert.strictEqual(exact.push(Buffer.from('')), '');
    assert.strictEqual(exact.truncated, false);
    assert.strictEqual(exact.push(Buffer.from('e')), '');
    assert.strictEqual(exact.truncated, true);
    assert.strictEqual(exact.push(Buffer.from('fgh')), '');
    assert.strictEqual(exact.bytes, 8);
  });

  test('a cut in the middle of a character drops the half character', () => {
    const capture = new StreamCapture(4);
    const text = capture.push(Buffer.from('ab€')) + capture.end(); // 'a','b', 2 of 3 bytes
    assert.strictEqual(text, 'ab�');
    assert.strictEqual(capture.truncated, true);
  });

  test('a BOM at the start is stripped once', () => {
    const capture = new StreamCapture(100);
    assert.strictEqual(capture.push(bytes(0xef, 0xbb, 0xbf, 0x61)), 'a');
    assert.strictEqual(capture.push(bytes(0xef, 0xbb, 0xbf)), '﻿');
  });
});

class FakeTimers implements BatcherTimers {
  callbacks = new Map<number, () => void>();
  delays: number[] = [];
  private next = 1;
  set(callback: () => void, ms: number): unknown {
    this.delays.push(ms);
    const handle = this.next++;
    this.callbacks.set(handle, callback);
    return handle;
  }
  clear(handle: unknown): void {
    this.callbacks.delete(handle as number);
  }
  fire(): void {
    for (const [handle, callback] of [...this.callbacks]) {
      this.callbacks.delete(handle);
      callback();
    }
  }
}

suite('output batcher', () => {
  const setup = (maxBytes = 64 * 1024) => {
    const timers = new FakeTimers();
    const out: [string, string][] = [];
    const batcher = new OutputBatcher((stream, text) => out.push([stream, text]), { timers, maxBytes, flushMs: 25 });
    return { timers, out, batcher };
  };

  test('chunks of one stream coalesce until the timer fires', () => {
    const { timers, out, batcher } = setup();
    batcher.add('stdout', 'a');
    batcher.add('stdout', 'b');
    assert.deepStrictEqual(out, []);
    assert.deepStrictEqual(timers.delays, [25]);
    timers.fire();
    assert.deepStrictEqual(out, [['stdout', 'ab']]);
  });

  test('a stream switch flushes in order', () => {
    const { out, batcher } = setup();
    batcher.add('stdout', 'a');
    batcher.add('stderr', 'b');
    batcher.add('stdout', 'c');
    batcher.flush();
    assert.deepStrictEqual(out, [['stdout', 'a'], ['stderr', 'b'], ['stdout', 'c']]);
  });

  test('the size limit flushes at once; flush() empties; empty adds are ignored', () => {
    const { timers, out, batcher } = setup(10);
    batcher.add('stdout', '');
    batcher.add('stdout', '123456');
    assert.deepStrictEqual(out, []);
    batcher.add('stdout', '7890');
    assert.deepStrictEqual(out, [['stdout', '1234567890']]);
    assert.strictEqual(timers.callbacks.size, 0);
    batcher.flush();
    assert.strictEqual(out.length, 1);
  });

  test('a disposed batcher emits nothing, not even what was pending', () => {
    const { timers, out, batcher } = setup();
    batcher.add('stdout', 'a');
    batcher.dispose();
    timers.fire();
    batcher.add('stdout', 'b');
    batcher.flush();
    assert.deepStrictEqual(out, []);
  });
});
