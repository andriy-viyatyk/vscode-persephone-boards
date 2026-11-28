import * as assert from 'assert';
import { Listeners, composeApi } from '../../../webview/persephone/primitives';

suite('persephone primitives: Listeners', () => {
  let logged: unknown[][];
  const log = (...args: unknown[]): void => void logged.push(args);
  setup(() => {
    logged = [];
  });

  test('add returns an unsubscribe function', () => {
    const listeners = new Listeners<[number]>('label', { log });
    const seen: number[] = [];
    const off = listeners.add((value) => void seen.push(value));
    listeners.emit(1);
    off();
    listeners.emit(2);
    assert.deepStrictEqual(seen, [1]);
    assert.strictEqual(listeners.size, 0);
  });

  test('replay runs synchronously inside add, before add returns', () => {
    const listeners = new Listeners<[string]>('label', { replay: () => ['now'], log });
    const seen: string[] = [];
    listeners.add((value) => void seen.push(value));
    assert.deepStrictEqual(seen, ['now']);
    listeners.emit('later');
    assert.deepStrictEqual(seen, ['now', 'later']);
  });

  test('a throwing callback is logged with the label and the others still run', () => {
    const listeners = new Listeners<[]>('label:', { log });
    const order: string[] = [];
    listeners.add(() => {
      throw new Error('boom');
    });
    listeners.add(() => void order.push('second'));
    listeners.emit();
    assert.deepStrictEqual(order, ['second']);
    assert.strictEqual(logged.length, 1);
    assert.strictEqual(logged[0][0], 'label:');
    assert.strictEqual((logged[0][1] as Error).message, 'boom');
  });

  test('a throwing replay is logged and the callback stays registered', () => {
    const listeners = new Listeners<[number]>('label', { replay: () => [1], log });
    listeners.add(() => {
      throw new Error('replay boom');
    });
    assert.strictEqual(logged.length, 1);
    assert.strictEqual(listeners.size, 1);
  });

  test('emit iterates a snapshot: a callback added during emit waits for the next one', () => {
    const listeners = new Listeners<[]>('label', { log });
    const calls: string[] = [];
    listeners.add(() => {
      calls.push('a');
      listeners.add(() => void calls.push('late'));
    });
    listeners.emit();
    assert.deepStrictEqual(calls, ['a']);
    listeners.emit();
    assert.deepStrictEqual(calls, ['a', 'a', 'late']);
  });
});

suite('persephone primitives: composeApi', () => {
  test('keeps getters without invoking them and does not freeze the result', () => {
    let reads = 0;
    const api = composeApi(
      {
        get live(): number {
          reads++;
          return 7;
        },
      },
      { plain: 1 },
    ) as { live: number; plain: number };
    assert.strictEqual(reads, 0);
    assert.strictEqual(api.live, 7);
    assert.strictEqual(reads, 1);
    assert.ok(!Object.isFrozen(api) && !Object.isSealed(api) && Object.isExtensible(api));
    assert.ok(Object.getOwnPropertyDescriptor(api, 'live')?.get);
  });

  test('a duplicate key throws with Persephone\'s text', () => {
    assert.throws(() => composeApi({ a: 1 }, { a: 2 }), { message: 'Duplicate board API member a.' });
  });
});
