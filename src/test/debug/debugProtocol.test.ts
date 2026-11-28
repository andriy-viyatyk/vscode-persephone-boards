import * as assert from 'assert';
import { BRIDGE_CHANNEL } from '../../bridge/protocol';
import { DEBUG_CHANNEL, MAX_STACK_CHARS, MAX_TEXT_CHARS, MAX_URL_CHARS, clampText, parsePageMessage } from '../../debug/debugProtocol';
import { answer, entries, hello, wireEntry } from '../helpers/debugMessages';

suite('debugProtocol', () => {
  test('the channel is not the bridge channel', () => {
    assert.notStrictEqual(DEBUG_CHANNEL, BRIDGE_CHANNEL);
  });

  test('clampText cuts with a count', () => {
    assert.strictEqual(clampText('abc', 3), 'abc');
    assert.strictEqual(clampText('abcdef', 3), 'abc... (+3 chars)');
  });

  test('accepts hello, entries and answers', () => {
    assert.strictEqual(parsePageMessage(hello('L1'))?.type, 'hello');
    const parsed = parsePageMessage(entries('L1', [wireEntry('x', { repeat: 3, source: { url: 'u', line: 1, col: 2 } })], 4));
    assert.strictEqual(parsed?.type, 'entries');
    if (parsed?.type === 'entries') {
      assert.strictEqual(parsed.suppressed, 4);
      assert.strictEqual(parsed.entries[0].repeat, 3);
    }
    assert.strictEqual(parsePageMessage(answer('L1', 7, { a: 1 }))?.type, 'answer');
    const failed = parsePageMessage({ ...answer('L1', 7, 0), ok: false, error: { code: 'x', message: 'y' } });
    assert.ok(failed?.type === 'answer' && !failed.ok);
  });

  test('rejects wrong channel, version, missing load, bad shapes', () => {
    assert.strictEqual(parsePageMessage({ ...hello('L1'), channel: 'board' }), undefined);
    assert.strictEqual(parsePageMessage({ ...hello('L1'), v: 2 }), undefined);
    assert.strictEqual(parsePageMessage({ ...hello('L1'), load: undefined }), undefined);
    assert.strictEqual(parsePageMessage({ ...hello('L1'), load: '' }), undefined);
    assert.strictEqual(parsePageMessage({ ...hello('L1'), load: 'x'.repeat(65) }), undefined);
    assert.strictEqual(parsePageMessage({ ...hello('L1'), type: 'nope' }), undefined);
    assert.strictEqual(parsePageMessage(null), undefined);
    assert.strictEqual(parsePageMessage('x'), undefined);
    assert.strictEqual(parsePageMessage(entries('L1', Array.from({ length: 101 }, () => wireEntry('x')))), undefined);
    assert.ok(parsePageMessage(entries('L1', Array.from({ length: 100 }, () => wireEntry('x')))));
    assert.strictEqual(parsePageMessage(entries('L1', [{ ...wireEntry('x'), text: 5 as unknown as string }])), undefined);
    assert.strictEqual(parsePageMessage(entries('L1', [{ ...wireEntry('x'), kind: 'weird' as never }])), undefined);
    assert.strictEqual(parsePageMessage(entries('L1', [{ ...wireEntry('x'), level: 'loud' as never }])), undefined);
    assert.strictEqual(parsePageMessage({ ...entries('L1', []), entries: 'x' }), undefined);
    assert.strictEqual(parsePageMessage({ ...answer('L1', 1, 0), id: 'x' }), undefined);
  });

  test('accepts app messages (register, notify) and rejects other events', () => {
    const base = { channel: DEBUG_CHANNEL, v: 1, type: 'app', load: 'L1' };
    const parsed = parsePageMessage({ ...base, event: 'register', data: { schemaVersion: 1 } });
    assert.ok(parsed?.type === 'app' && parsed.event === 'register');
    assert.deepStrictEqual(parsed.data, { schemaVersion: 1 });
    assert.ok(parsePageMessage({ ...base, event: 'notify', data: { text: 'x' } })?.type === 'app');
    assert.strictEqual(parsePageMessage({ ...base, event: 'other', data: {} }), undefined);
    assert.strictEqual(parsePageMessage({ ...base, data: {} }), undefined);
    assert.strictEqual(parsePageMessage({ ...base, load: '', event: 'notify' }), undefined);
  });

  test('re-applies the caps', () => {
    const parsed = parsePageMessage(
      entries('L1', [
        wireEntry('t'.repeat(MAX_TEXT_CHARS + 100), {
          stack: 's'.repeat(MAX_STACK_CHARS + 100),
          source: { url: 'u'.repeat(MAX_URL_CHARS + 50), line: 1, col: 1 },
        }),
      ]),
    );
    assert.ok(parsed?.type === 'entries');
    const entry = parsed.entries[0];
    assert.ok(entry.text.endsWith('(+100 chars)'));
    assert.ok(entry.stack?.endsWith('(+100 chars)'));
    assert.ok(entry.source?.url.endsWith('(+50 chars)'));
  });
});
