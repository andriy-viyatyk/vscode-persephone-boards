import * as assert from 'assert';
import { DebugBuffer, type NewEntry } from '../../debug/debugBuffer';

const entry = (text: string, extra: Partial<NewEntry> = {}): NewEntry => ({ time: 1, kind: 'console', level: 'log', text, ...extra });

suite('DebugBuffer', () => {
  test('evicts the oldest at capacity and counts dropped', () => {
    const buffer = new DebugBuffer(3);
    for (let i = 1; i <= 5; i++) {
      buffer.push(entry(`m${i}`));
    }
    const result = buffer.read();
    assert.deepStrictEqual(result.entries.map((e) => e.text), ['m3', 'm4', 'm5']);
    assert.strictEqual(result.dropped, 2);
    assert.strictEqual(result.nextSeq, 6);
  });

  test('seq continues across clear; the marker survives its own clear and reloads counts', () => {
    const buffer = new DebugBuffer();
    buffer.push(entry('a'));
    buffer.push(entry('b'));
    buffer.addSuppressed(3);
    buffer.markReload('page reloaded', 5);
    let result = buffer.read();
    assert.deepStrictEqual(result.entries.map((e) => [e.kind, e.seq]), [['marker', 3]]);
    assert.strictEqual(result.reloads, 1);
    assert.strictEqual(result.dropped, 0);
    assert.strictEqual(result.suppressed, 0);
    buffer.push(entry('c'));
    buffer.markReload('page reloaded', 6);
    result = buffer.read();
    assert.strictEqual(result.reloads, 2);
    assert.strictEqual(result.entries.length, 1);
    assert.strictEqual(result.entries[0].seq, 5);
  });

  test('minLevel uses the DevTools ranks; marker and bridge entries stay', () => {
    const buffer = new DebugBuffer();
    for (const level of ['debug', 'log', 'info', 'warn', 'error'] as const) {
      buffer.push(entry(level, { level }));
    }
    buffer.push(entry('bridge', { kind: 'bridge', level: 'info' }));
    buffer.push(entry('marker', { kind: 'marker', level: 'debug' }));
    assert.deepStrictEqual(buffer.read({ minLevel: 'info' }).entries.map((e) => e.text), ['log', 'info', 'warn', 'error', 'bridge', 'marker']);
    assert.deepStrictEqual(buffer.read({ minLevel: 'warn' }).entries.map((e) => e.text), ['warn', 'error', 'bridge', 'marker']);
    assert.deepStrictEqual(buffer.read({ minLevel: 'error', kinds: ['console'] }).entries.map((e) => e.text), ['error']);
  });

  test('sinceSeq, kinds and limit', () => {
    const buffer = new DebugBuffer();
    for (let i = 1; i <= 6; i++) {
      buffer.push(entry(`m${i}`, { kind: i % 2 === 0 ? 'error' : 'console' }));
    }
    assert.deepStrictEqual(buffer.read({ sinceSeq: 5 }).entries.map((e) => e.text), ['m5', 'm6']);
    assert.deepStrictEqual(buffer.read({ kinds: ['error'] }).entries.map((e) => e.text), ['m2', 'm4', 'm6']);
    assert.deepStrictEqual(buffer.read({ limit: 2 }).entries.map((e) => e.text), ['m5', 'm6']);
    const page = buffer.read({ sinceSeq: 2, limit: 2 });
    assert.deepStrictEqual(page.entries.map((e) => e.text), ['m2', 'm3']);
    assert.strictEqual(page.nextSeq, 4);
    assert.deepStrictEqual(buffer.read({ sinceSeq: page.nextSeq }).entries.map((e) => e.text), ['m4', 'm5', 'm6']);
    assert.strictEqual(buffer.read({ sinceSeq: 100 }).nextSeq, 7);
  });
});
