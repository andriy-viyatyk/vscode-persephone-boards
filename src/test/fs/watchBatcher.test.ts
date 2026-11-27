import * as assert from 'assert';
import type { BoardFsChangeBatch } from '../../bridge/protocol';
import { WatchBatcher, mergeKinds, type BatchTimers, type ChangeKind } from '../../fs/watchBatcher';

class FakeClock implements BatchTimers<number> {
  now = 0;
  private nextId = 1;
  private readonly timers = new Map<number, { at: number; callback: () => void }>();
  set(callback: () => void, ms: number): number {
    const id = this.nextId++;
    this.timers.set(id, { at: this.now + ms, callback });
    return id;
  }
  clear(handle: number): void {
    this.timers.delete(handle);
  }
  advance(ms: number): void {
    this.now += ms;
    for (const [id, timer] of [...this.timers]) {
      if (timer.at <= this.now) {
        this.timers.delete(id);
        timer.callback();
      }
    }
  }
  get pending(): number {
    return this.timers.size;
  }
}

function make(maxChanges = 200) {
  const clock = new FakeClock();
  const batches: BoardFsChangeBatch[] = [];
  const batcher = new WatchBatcher({ debounceMs: 100, maxChanges, timers: clock, flush: (batch) => batches.push(batch) });
  return { clock, batches, batcher };
}

suite('WatchBatcher', () => {
  test('merge table: every pair', () => {
    const table: [ChangeKind, ChangeKind, ChangeKind | undefined][] = [
      ['created', 'created', 'created'],
      ['created', 'changed', 'created'],
      ['created', 'deleted', undefined],
      ['changed', 'created', 'changed'],
      ['changed', 'changed', 'changed'],
      ['changed', 'deleted', 'deleted'],
      ['deleted', 'created', 'changed'],
      ['deleted', 'changed', 'changed'],
      ['deleted', 'deleted', 'deleted'],
    ];
    for (const [previous, next, expected] of table) {
      assert.strictEqual(mergeKinds(previous, next), expected, `${previous} + ${next}`);
    }
  });

  test('debounce: one batch after the last event; created+deleted vanishes', () => {
    const { clock, batches, batcher } = make();
    batcher.add('a.md', 'created');
    clock.advance(60);
    batcher.add('a.md', 'changed');
    batcher.add('b.md', 'deleted');
    batcher.add('c.md', 'created');
    batcher.add('c.md', 'deleted');
    clock.advance(99);
    assert.strictEqual(batches.length, 0);
    clock.advance(1);
    assert.deepStrictEqual(batches, [
      {
        changes: [
          { path: 'a.md', kind: 'created' },
          { path: 'b.md', kind: 'deleted' },
        ],
        overflow: false,
      },
    ]);
  });

  test('overflow keeps the first N paths and flags it; merges of known paths still apply', () => {
    const { clock, batches, batcher } = make(3);
    for (const name of ['1', '2', '3', '4', '5']) {
      batcher.add(name, 'created');
    }
    batcher.add('1', 'changed');
    clock.advance(100);
    assert.strictEqual(batches[0].overflow, true);
    assert.deepStrictEqual(batches[0].changes.map((change) => change.path), ['1', '2', '3']);
  });

  test('flush empties; nothing pending posts nothing; a later change starts a new batch', () => {
    const { clock, batches, batcher } = make();
    batcher.flush();
    assert.strictEqual(batches.length, 0);
    batcher.add('a', 'changed');
    batcher.flush();
    assert.strictEqual(batches.length, 1);
    assert.strictEqual(clock.pending, 0);
    clock.advance(500);
    assert.strictEqual(batches.length, 1);
    batcher.add('b', 'changed');
    clock.advance(100);
    assert.deepStrictEqual(batches[1].changes, [{ path: 'b', kind: 'changed' }]);
  });

  test('a disposed batcher posts nothing and holds no timer', () => {
    const { clock, batches, batcher } = make();
    batcher.add('a', 'changed');
    batcher.dispose();
    assert.strictEqual(clock.pending, 0);
    batcher.add('b', 'changed');
    batcher.flush();
    clock.advance(1000);
    assert.strictEqual(batches.length, 0);
  });
});
