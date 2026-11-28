import * as assert from 'assert';
import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';
import { PERSEPHONE_WATCH_EVENT } from '../../bridge/protocol';
import { PathWatchHub, type WatcherSource } from '../../files/pathWatchHub';
import type { ChangeKind } from '../../fs/watchBatcher';
import { makeFixture, rejection, type Fixture } from './fsHarness';

interface FakeSubscription {
  folder: string;
  recursive: boolean;
  emit(path: string, kind: ChangeKind): void;
  disposed: boolean;
}

class FakeSource implements WatcherSource {
  readonly subscriptions: FakeSubscription[] = [];
  watch(folder: string, recursive: boolean, onEvent: (path: string, kind: ChangeKind) => void) {
    const subscription: FakeSubscription = { folder, recursive, emit: onEvent, disposed: false };
    this.subscriptions.push(subscription);
    return { dispose: () => void (subscription.disposed = true) };
  }
}

class FakeTimers {
  private next = 1;
  readonly pending = new Map<number, () => void>();
  set = (callback: () => void): number => {
    const id = this.next++;
    this.pending.set(id, callback);
    return id;
  };
  clear = (handle: unknown): void => void this.pending.delete(handle as number);
  fire(): void {
    const callbacks = [...this.pending.values()];
    this.pending.clear();
    callbacks.forEach((callback) => callback());
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

suite('files PathWatchHub', () => {
  let fx: Fixture;
  let source: FakeSource;
  let timers: FakeTimers;
  let posted: Array<{ event: string; data: { watchId: number; batch: { changes: Array<{ path: string; type: string }>; rescan?: true; ended?: string } } }>;
  let hub: PathWatchHub;
  let file: string;
  setup(() => {
    fx = makeFixture('board');
    source = new FakeSource();
    timers = new FakeTimers();
    posted = [];
    file = nodePath.join(fx.board, 'a.txt');
    nodeFs.writeFileSync(file, 'a');
    hub = new PathWatchHub({
      access: fx.access,
      grant: () => fx.grant.value,
      source,
      timers,
      platform: process.platform,
      post: (event, data) => posted.push({ event, data: data as never }),
    });
  });
  teardown(() => {
    hub.dispose();
    fx.cleanup();
  });

  test('validation messages in Persephone order', async () => {
    const cases: Array<[unknown, unknown, unknown, string]> = [
      [0, 'a.txt', undefined, 'Watch id must be a positive integer.'],
      [1.5, 'a.txt', undefined, 'Watch id must be a positive integer.'],
      [1, '  ', undefined, 'A non-empty watch path is required.'],
      [1, 5, undefined, 'A non-empty watch path is required.'],
      [1, 'a.txt', [], 'Watch options must be a plain object.'],
      [1, 'a.txt', { recursive: 'y' }, 'Watch recursive must be a boolean.'],
      [1, 'a.txt', { debounceMs: 10 }, 'Watch debounceMs must be an integer from 50 to 60000.'],
    ];
    for (const [id, path, options, message] of cases) {
      const failure = await rejection(hub.watch(id, path, options));
      assert.deepStrictEqual([failure.boardCode, failure.message], ['invalid-argument', message]);
    }
    await hub.watch(1, 'a.txt', undefined);
    assert.strictEqual((await rejection(hub.watch(1, 'a.txt', undefined))).message, 'This watch id is already in use.');
  });

  test('target errors: missing, outside the scope, recursive on a file', async () => {
    const missing = await rejection(hub.watch(1, 'missing.txt', undefined));
    assert.deepStrictEqual([missing.boardCode, missing.message], ['not-found', 'The watch target does not exist.']);
    const outside = await rejection(hub.watch(2, fx.outside, undefined));
    assert.deepStrictEqual([outside.boardCode, outside.message], ['permission-denied', 'The board is not authorized to watch this path.']);
    const recursive = await rejection(hub.watch(3, 'a.txt', { recursive: true }));
    assert.deepStrictEqual([recursive.boardCode, recursive.message], ['invalid-argument', 'Recursive watches require a folder.']);
    assert.strictEqual(hub.size, 0);
  });

  test('cap of 64 live watches', async () => {
    for (let id = 1; id <= 64; id += 1) {
      await hub.watch(id, 'a.txt', undefined);
    }
    const over = await rejection(hub.watch(65, 'a.txt', undefined));
    assert.deepStrictEqual([over.boardCode, over.message], ['too-many-watches', 'A board can have at most 64 live watches.']);
    hub.unwatch(1);
    await hub.watch(65, 'a.txt', undefined);
  });

  test('a folder watch batches created/changed/deleted with absolute paths; empty batches are not posted', async () => {
    await hub.watch(7, '.', { recursive: true, debounceMs: 50 });
    assert.deepStrictEqual([source.subscriptions[0].folder, source.subscriptions[0].recursive], [fx.board, true]);
    const created = nodePath.join(fx.board, 'new.txt');
    nodeFs.writeFileSync(created, 'n');
    source.subscriptions[0].emit(created, 'created');
    source.subscriptions[0].emit(created, 'changed');
    source.subscriptions[0].emit(file, 'changed');
    timers.fire();
    await settle();
    assert.deepStrictEqual(posted.map((message) => message.event), [PERSEPHONE_WATCH_EVENT]);
    assert.strictEqual(posted[0].data.watchId, 7);
    assert.deepStrictEqual(posted[0].data.batch.changes.sort((a, b) => a.path.localeCompare(b.path)), [
      { path: file, type: 'changed' },
      { path: created, type: 'created' },
    ]);
    timers.fire();
    await settle();
    assert.strictEqual(posted.length, 1);
  });

  test('a file watch goes through its parent with an exact-path filter', async () => {
    await hub.watch(1, 'a.txt', undefined);
    const subscription = source.subscriptions[0];
    assert.deepStrictEqual([subscription.folder, subscription.recursive], [fx.board, false]);
    subscription.emit(nodePath.join(fx.board, 'other.txt'), 'changed');
    assert.strictEqual(timers.pending.size, 0);
    subscription.emit(file, 'changed');
    timers.fire();
    await settle();
    assert.deepStrictEqual(posted[0].data.batch.changes, [{ path: file, type: 'changed' }]);
  });

  test('overflow reports rescan with the paths kept so far', async () => {
    await hub.watch(1, '.', { recursive: true });
    const subscription = source.subscriptions[0];
    for (let index = 0; index < 1005; index += 1) {
      subscription.emit(nodePath.join(fx.board, `f${index}.txt`), 'created');
    }
    timers.fire();
    await settle();
    assert.strictEqual(posted[0].data.batch.rescan, true);
    assert.strictEqual(posted[0].data.batch.changes.length, 1000);
  });

  test('a deleted file ends the watch as removed; an atomic save (delete + create) does not', async () => {
    await hub.watch(1, 'a.txt', undefined);
    const subscription = source.subscriptions[0];
    subscription.emit(file, 'deleted');
    subscription.emit(file, 'created');
    timers.fire();
    await settle();
    assert.deepStrictEqual(posted[0].data.batch.changes, [{ path: file, type: 'changed' }]);
    assert.strictEqual(posted[0].data.batch.ended, undefined);
    nodeFs.rmSync(file);
    subscription.emit(file, 'deleted');
    timers.fire();
    await settle();
    assert.strictEqual(posted[1].data.batch.ended, 'removed');
    assert.strictEqual(subscription.disposed, true);
    assert.strictEqual(hub.size, 0);
    subscription.emit(file, 'changed');
    assert.strictEqual(timers.pending.size, 0, 'no events after ended');
  });

  test('a revoked grant ends the watch once with ended revoked', async () => {
    await hub.watch(1, 'a.txt', undefined);
    const subscription = source.subscriptions[0];
    fx.setGrant(false);
    subscription.emit(file, 'changed');
    timers.fire();
    await settle();
    assert.deepStrictEqual(posted.map((message) => message.data.batch), [{ changes: [], ended: 'revoked' }]);
    assert.strictEqual(hub.size, 0);
  });

  test('recheckAll ends a revoked watch at once', async () => {
    await hub.watch(1, 'a.txt', undefined);
    fx.setGrant(false);
    hub.recheckAll();
    await settle();
    assert.deepStrictEqual(posted.map((message) => message.data.batch.ended), ['revoked']);
  });

  test('the hosted document is watchable under fileSystem false, nothing else is', async () => {
    fx.setGrant(false);
    fx.hosted.path = file;
    await hub.watch(1, file, undefined);
    assert.strictEqual(hub.size, 1);
    const other = nodePath.join(fx.board, 'b.txt');
    nodeFs.writeFileSync(other, 'b');
    const refused = await rejection(hub.watch(2, other, undefined));
    assert.deepStrictEqual([refused.boardCode, refused.message], ['permission-denied', 'The board is not authorized to watch this path.']);
  });

  test('dropAll and the idempotent unwatch', async () => {
    await hub.watch(1, 'a.txt', undefined);
    await hub.watch(2, '.', undefined);
    hub.unwatch(1);
    hub.unwatch(1);
    assert.strictEqual(source.subscriptions[0].disposed, true);
    hub.dropAll();
    assert.strictEqual(source.subscriptions[1].disposed, true);
    assert.strictEqual(hub.size, 0);
    assert.strictEqual(posted.length, 0, 'dropped watches report nothing');
    assert.throws(() => hub.unwatch(0), (error: { boardCode: string }) => error.boardCode === 'invalid-argument');
  });
});
