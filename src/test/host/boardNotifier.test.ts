import * as assert from 'assert';
import { BoardNotifier, NOTIFY_MAX_PER_WINDOW, NOTIFY_WINDOW_MS } from '../../host/boardNotifier';

function build() {
  const shown: string[] = [];
  const logged: string[] = [];
  let time = 1_000;
  const notifier = new BoardNotifier(
    'My Board',
    { info: (message) => void shown.push(`info:${message}`), warning: (message) => void shown.push(`warning:${message}`), error: (message) => void shown.push(`error:${message}`) },
    { warn: (message) => void logged.push(message) },
    () => time,
  );
  return { notifier, shown, logged, advance: (ms: number) => void (time += ms) };
}

suite('BoardNotifier', () => {
  test('success maps to information; warning and error use their own window; only warning and error reach the log', () => {
    const { notifier, shown, logged } = build();
    notifier.notify('a', 'info');
    notifier.notify('b', 'success');
    notifier.notify('c', 'warning');
    notifier.notify('d', 'error');
    assert.deepStrictEqual(shown, ['info:a', 'info:b', 'warning:c', 'error:d']);
    assert.deepStrictEqual(logged, ['[My Board] warning: c', '[My Board] error: d']);
  });

  test('flood cap: 20 per 10 seconds, the rest dropped with exactly one log line', () => {
    const { notifier, shown, logged } = build();
    for (let index = 0; index < NOTIFY_MAX_PER_WINDOW + 15; index++) {
      notifier.notify(`m${index}`, 'info');
    }
    assert.strictEqual(shown.length, NOTIFY_MAX_PER_WINDOW);
    assert.strictEqual(logged.length, 1);
    assert.match(logged[0], /more than 20 notifications in 10 seconds/);
  });

  test('a new window starts after 10 seconds', () => {
    const { notifier, shown, advance } = build();
    for (let index = 0; index < 25; index++) {
      notifier.notify('x', 'info');
    }
    advance(NOTIFY_WINDOW_MS - 1);
    notifier.notify('still blocked', 'info');
    assert.strictEqual(shown.length, 20);
    advance(1);
    notifier.notify('again', 'info');
    assert.strictEqual(shown.length, 21);
    assert.strictEqual(shown[20], 'info:again');
  });
});
