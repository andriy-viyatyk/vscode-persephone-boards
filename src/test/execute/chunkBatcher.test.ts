import * as assert from 'assert';
import { ChunkBatcher } from '../../execute/chunkBatcher';
import type { BatcherTimers } from '../../execute/streamCapture';

function fakeTimers() {
  const pending: Array<() => void> = [];
  const timers: BatcherTimers = {
    set: (callback) => {
      pending.push(callback);
      return pending.length - 1;
    },
    clear: (handle) => {
      pending[handle as number] = () => undefined;
    },
  };
  return { timers, fire: () => pending.splice(0).forEach((callback) => callback()) };
}

const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString();

suite('ChunkBatcher', () => {
  test('coalesces per stream and flushes on the timer', () => {
    const { timers, fire } = fakeTimers();
    const out: Array<[string, string]> = [];
    const batcher = new ChunkBatcher((stream, bytes) => out.push([stream, text(bytes)]), { timers });
    batcher.add('stdout', Buffer.from('a'));
    batcher.add('stdout', Buffer.from('b'));
    assert.deepStrictEqual(out, []);
    fire();
    assert.deepStrictEqual(out, [['stdout', 'ab']]);
  });

  test('flushes on a stream switch, keeping the interleaving', () => {
    const { timers } = fakeTimers();
    const out: Array<[string, string]> = [];
    const batcher = new ChunkBatcher((stream, bytes) => out.push([stream, text(bytes)]), { timers });
    batcher.add('stdout', Buffer.from('a'));
    batcher.add('stderr', Buffer.from('b'));
    batcher.add('stdout', Buffer.from('c'));
    batcher.flush();
    assert.deepStrictEqual(out, [['stdout', 'a'], ['stderr', 'b'], ['stdout', 'c']]);
  });

  test('flushes at maxBytes at once and emits a private copy', () => {
    const { timers } = fakeTimers();
    const out: Uint8Array[] = [];
    const batcher = new ChunkBatcher((_stream, bytes) => out.push(bytes), { timers, maxBytes: 4 });
    const source = Buffer.from('abcd');
    batcher.add('stdout', source);
    assert.strictEqual(out.length, 1);
    source.fill(0);
    assert.strictEqual(text(out[0]), 'abcd');
  });

  test('dispose drops what is pending; empty chunks are ignored', () => {
    const { timers, fire } = fakeTimers();
    const out: unknown[] = [];
    const batcher = new ChunkBatcher((...args) => out.push(args), { timers });
    batcher.add('stdout', Buffer.alloc(0));
    batcher.add('stdout', Buffer.from('x'));
    batcher.dispose();
    fire();
    batcher.flush();
    assert.deepStrictEqual(out, []);
  });
});
