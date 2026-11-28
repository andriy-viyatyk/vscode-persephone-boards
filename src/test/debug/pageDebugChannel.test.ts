import * as assert from 'assert';
import { DebugBuffer } from '../../debug/debugBuffer';
import { DEBUG_CHANNEL, DEBUG_PROTOCOL_VERSION, type HostCommand } from '../../debug/debugProtocol';
import { DebugRequestError, DebugRequestTracker } from '../../debug/debugRequests';
import { PageDebugChannel } from '../../debug/pageDebugChannel';
import { FakeTimers } from '../agent/fakeTimers';
import { answer, entries, hello, wireEntry } from '../helpers/debugMessages';
import { FakeDebugWebview } from '../helpers/fakeDebugWebview';

function setup(options: { maxEntriesPerSecond?: number; now?: () => number } = {}) {
  const webview = new FakeDebugWebview();
  const buffer = new DebugBuffer();
  const timers = new FakeTimers();
  const tracker = new DebugRequestTracker(timers);
  const channel = new PageDebugChannel(webview, buffer, tracker, { now: options.now ?? (() => 1), maxEntriesPerSecond: options.maxEntriesPerSecond });
  return { webview, buffer, timers, tracker, channel };
}

suite('PageDebugChannel', () => {
  test('an app message of the current load reaches onApp; one of an old load or before hello does not', () => {
    const webview = new FakeDebugWebview();
    const seen: [string, unknown][] = [];
    new PageDebugChannel(webview, new DebugBuffer(), new DebugRequestTracker(new FakeTimers()), { onApp: (event, data) => seen.push([event, data]) });
    const app = (load: string, event: string, data: unknown) => ({ channel: DEBUG_CHANNEL, v: DEBUG_PROTOCOL_VERSION, type: 'app', load, event, data });
    webview.emit(app('L1', 'register', 'too early'));
    webview.emit(hello('L1'));
    webview.emit(app('L1', 'register', { a: 1 }));
    webview.emit(app('OLD', 'notify', 'stale'));
    webview.emit(app('L1', 'bogus', 'bad event'));
    webview.emit(app('L1', 'notify', { text: 'x' }));
    assert.deepStrictEqual(seen, [['register', { a: 1 }], ['notify', { text: 'x' }]]);
  });

  test('entries of the current load reach the buffer', () => {
    const { webview, buffer, channel } = setup();
    assert.strictEqual(channel.loaded, false);
    webview.emit(hello('L1'));
    assert.strictEqual(channel.loaded, true);
    webview.emit(entries('L1', [wireEntry('a'), wireEntry('b', { level: 'warn', repeat: 4 })], 7));
    const result = buffer.read();
    assert.deepStrictEqual(result.entries.map((e) => [e.text, e.level, e.repeat]), [['a', 'log', 1], ['b', 'warn', 4]]);
    assert.strictEqual(result.suppressed, 7);
  });

  test('entries before hello, of a stale load, or on the bridge channel are dropped', () => {
    const { webview, buffer } = setup();
    webview.emit(entries('L1', [wireEntry('too early')]));
    webview.emit(hello('L1'));
    webview.emit(entries('OLD', [wireEntry('stale')]));
    webview.emit({ channel: 'board', v: 1, id: 1, method: 'hello' });
    webview.emit({ ...entries('L1', [wireEntry('bad version')]), v: 2 });
    assert.strictEqual(buffer.read().entries.length, 0);
  });

  test('the first load leaves no marker; noteReload marks, clears, and the new hello is adopted silently', () => {
    const { webview, buffer, channel } = setup();
    channel.noteReload(); // first assignment of html
    webview.emit(hello('L1'));
    webview.emit(entries('L1', [wireEntry('old')]));
    channel.noteReload();
    assert.strictEqual(channel.loaded, false);
    webview.emit(entries('L1', [wireEntry('old document, late')]));
    webview.emit(hello('L2'));
    webview.emit(entries('L2', [wireEntry('new')]));
    const result = buffer.read();
    assert.deepStrictEqual(result.entries.map((e) => [e.kind, e.text]), [['marker', 'page reloaded'], ['console', 'new']]);
    assert.strictEqual(result.reloads, 1);
  });

  test('two noteReload calls before one hello mark once', () => {
    const { webview, buffer, channel } = setup();
    webview.emit(hello('L1'));
    channel.noteReload();
    channel.noteReload();
    webview.emit(hello('L2'));
    assert.strictEqual(buffer.read().reloads, 1);
  });

  test('a hello with a new load id while one is current marks and clears (the page restarted itself)', () => {
    const { webview, buffer, tracker } = setup();
    webview.emit(hello('L1'));
    webview.emit(entries('L1', [wireEntry('before')]));
    const pending = tracker.start(() => undefined);
    webview.emit(hello('L2'));
    const result = buffer.read();
    assert.deepStrictEqual(result.entries.map((e) => [e.kind, e.text]), [['marker', 'page reloaded (the page restarted itself)']]);
    return assert.rejects(pending, (error: DebugRequestError) => error.code === 'page-reloaded');
  });

  test('noteReload rejects pending requests with page-reloaded', async () => {
    const { webview, channel } = setup();
    webview.emit(hello('L1'));
    const pending = channel.request('ping');
    channel.noteReload();
    await assert.rejects(pending, (error: DebugRequestError) => error.code === 'page-reloaded');
  });

  test('the host gate: 101 entries in a message are rejected whole, and only 500 per second are accepted', () => {
    let now = 10_000;
    const { webview, buffer } = setup({ now: () => now });
    webview.emit(hello('L1'));
    webview.emit(entries('L1', Array.from({ length: 101 }, (_, i) => wireEntry(`x${i}`))));
    assert.strictEqual(buffer.read().entries.length, 0);
    for (let batch = 0; batch < 6; batch++) {
      webview.emit(entries('L1', Array.from({ length: 100 }, (_, i) => wireEntry(`b${batch}-${i}`))));
    }
    let result = buffer.read();
    assert.strictEqual(result.entries.length, 500);
    assert.strictEqual(result.suppressed, 100);
    now += 1000;
    webview.emit(entries('L1', [wireEntry('next-second')]));
    result = buffer.read();
    assert.strictEqual(result.entries[result.entries.length - 1].text, 'next-second');
  });

  test('request round trip, with the command envelope', async () => {
    const { webview, channel } = setup();
    webview.emit(hello('L1'));
    const pending = channel.request('ping', { a: 1 });
    await Promise.resolve();
    const command = webview.posted[0] as HostCommand;
    assert.deepStrictEqual(
      { channel: command.channel, v: command.v, type: command.type, command: command.command, args: command.args },
      { channel: DEBUG_CHANNEL, v: DEBUG_PROTOCOL_VERSION, type: 'command', command: 'ping', args: { a: 1 } },
    );
    webview.emit(answer('L1', command.id, { ok: 1 }));
    assert.deepStrictEqual(await pending, { ok: 1 });
  });

  test('an answer of another load is ignored; the request times out', async () => {
    const { webview, channel, timers } = setup();
    webview.emit(hello('L1'));
    const pending = channel.request('ping', undefined, 100);
    await Promise.resolve();
    webview.emit(answer('OLD', (webview.posted[0] as HostCommand).id, 1));
    timers.fireAll();
    await assert.rejects(pending, (error: DebugRequestError) => error.code === 'timeout');
  });

  test('postMessage resolving false is page-unavailable', async () => {
    const { webview, channel } = setup();
    webview.postResult = false;
    await assert.rejects(channel.request('ping'), (error: DebugRequestError) => error.code === 'page-unavailable');
  });

  test('dispose stops listening and rejects pending requests with page-closed', async () => {
    const { webview, buffer, channel } = setup();
    webview.emit(hello('L1'));
    const pending = channel.request('ping');
    channel.dispose();
    assert.strictEqual(webview.listeners, 0);
    webview.emit(entries('L1', [wireEntry('after')]));
    assert.strictEqual(buffer.read().entries.length, 0);
    await assert.rejects(pending, (error: DebugRequestError) => error.code === 'page-closed');
    await assert.rejects(channel.request('ping'), (error: DebugRequestError) => error.code === 'page-closed');
  });
});
