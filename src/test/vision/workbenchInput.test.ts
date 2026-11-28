import * as assert from 'assert';
import { CdpError } from '../../vision/cdpClient';
import { ScreenError } from '../../vision/screenCdp';
import { KEY_NAMES, MAX_TYPED_CHARS, checkPoint, clickAt, clickRef, insertText, parseKeySpec, pressKey } from '../../vision/workbenchInput';
import { FakeCdp } from './fakeCdp';

suite('parseKeySpec', () => {
  test('letters, digits, function keys, named keys and punctuation', () => {
    assert.deepStrictEqual(
      ['a', 'Z', '0', '9', 'F1', 'f12'].map((spec) => parseKeySpec(spec).vk),
      [65, 90, 48, 57, 112, 123],
    );
    assert.strictEqual(parseKeySpec('a').code, 'KeyA');
    assert.strictEqual(parseKeySpec('7').code, 'Digit7');
    const named: Record<string, number> = {
      Enter: 13, Escape: 27, Esc: 27, Tab: 9, Backspace: 8, Delete: 46, Space: 32, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, PageUp: 33, PageDown: 34,
    };
    for (const [name, vk] of Object.entries(named)) {
      assert.strictEqual(parseKeySpec(name).vk, vk, name);
      assert.strictEqual(parseKeySpec(name.toLowerCase()).vk, vk, name);
    }
    const punct: Record<string, number> = { ',': 188, '.': 190, '/': 191, ';': 186, "'": 222, '[': 219, ']': 221, '\\': 220, '-': 189, '=': 187, '`': 192 };
    for (const [key, vk] of Object.entries(punct)) {
      assert.strictEqual(parseKeySpec(key).vk, vk, key);
    }
  });

  test('modifiers in any case and order; bits Alt 1, Ctrl 2, Meta 4, Shift 8; normalized spelling', () => {
    const chord = parseKeySpec('shift+CTRL+p');
    assert.deepStrictEqual([chord.modifiers, chord.normalized, chord.downType], [10, 'Ctrl+Shift+P', 'rawKeyDown']);
    assert.strictEqual(parseKeySpec('Alt+ArrowLeft').modifiers, 1);
    assert.strictEqual(parseKeySpec('Cmd+K').modifiers, 4);
    assert.strictEqual(parseKeySpec('Win+K').modifiers, 4);
    assert.strictEqual(parseKeySpec('Control+Alt+Delete').normalized, 'Ctrl+Alt+Delete');
    assert.strictEqual(parseKeySpec('Ctrl+Shift+P').vk, 80);
  });

  test('dispatch kind: printable keys are keyDown with text, Enter has \\r, chords and others are rawKeyDown', () => {
    assert.deepStrictEqual([parseKeySpec('a').downType, parseKeySpec('a').text], ['keyDown', 'a']);
    assert.deepStrictEqual([parseKeySpec('Shift+a').text, parseKeySpec('Shift+a').key], ['A', 'A']);
    assert.strictEqual(parseKeySpec('Shift+1').text, '!');
    assert.deepStrictEqual([parseKeySpec('Enter').downType, parseKeySpec('Enter').text], ['keyDown', '\r']);
    assert.strictEqual(parseKeySpec('Ctrl+Enter').downType, 'rawKeyDown');
    assert.strictEqual(parseKeySpec('Ctrl+a').text, undefined);
    assert.deepStrictEqual([parseKeySpec('Escape').downType, parseKeySpec('F1').downType, parseKeySpec('ArrowUp').text], ['rawKeyDown', 'rawKeyDown', undefined]);
    assert.strictEqual(parseKeySpec('Space').text, ' ');
  });

  test('an unknown key or modifier is a bad-args error that lists the accepted names', () => {
    for (const spec of ['', 'Ctrl+', 'Banana', 'Ctrl+F13', 'Hyper+A']) {
      assert.throws(() => parseKeySpec(spec), (error: unknown) => error instanceof ScreenError && error.code === 'bad-args' && /Unknown (key|modifier)/.test(error.message), spec);
    }
    assert.throws(() => parseKeySpec('Banana'), (error: unknown) => error instanceof Error && error.message.includes(KEY_NAMES) && error.message.includes('Example'));
  });
});

suite('pressKey', () => {
  test('keyDown (with text) then keyUp for a plain key; rawKeyDown with modifiers for a chord', async () => {
    const cdp = new FakeCdp().onTarget('w', 'Input.dispatchKeyEvent', () => ({}));
    const session = await cdp.attach('w');
    await pressKey(session, parseKeySpec('Enter'));
    await pressKey(session, parseKeySpec('Ctrl+B'));
    const events = cdp.callsOf('Input.dispatchKeyEvent').map((call) => call.params!);
    assert.deepStrictEqual(events.map((event) => event.type), ['keyDown', 'keyUp', 'rawKeyDown', 'keyUp']);
    assert.strictEqual(events[0].text, '\r');
    assert.deepStrictEqual([events[2].modifiers, events[2].windowsVirtualKeyCode, events[2].code], [2, 66, 'KeyB']);
    assert.strictEqual(events[3].modifiers, 2);
  });
});

suite('clickAt', () => {
  test('moves, presses and releases with the button bits and modifiers; double click sends clickCount 2', async () => {
    const cdp = new FakeCdp().onTarget('w', 'Input.dispatchMouseEvent', () => ({}));
    const session = await cdp.attach('w');
    await clickAt(session, { x: 10, y: 20 }, { modifiers: ['ctrl', 'shift'] });
    const single = cdp.callsOf('Input.dispatchMouseEvent').map((call) => call.params!);
    assert.deepStrictEqual(single.map((event) => event.type), ['mouseMoved', 'mousePressed', 'mouseReleased']);
    assert.deepStrictEqual([single[1].x, single[1].y, single[1].button, single[1].buttons, single[1].clickCount, single[1].modifiers], [10, 20, 'left', 1, 1, 10]);
    assert.deepStrictEqual([single[2].buttons, single[2].clickCount], [0, 1]);
    cdp.calls = [];
    await clickAt(session, { x: 1, y: 2 }, { button: 'right', doubleClick: true });
    const double = cdp.callsOf('Input.dispatchMouseEvent').map((call) => call.params!);
    assert.deepStrictEqual(double.map((event) => `${event.type}${event.clickCount ?? ''}`), ['mouseMoved', 'mousePressed1', 'mouseReleased1', 'mousePressed2', 'mouseReleased2']);
    assert.deepStrictEqual([double[1].button, double[1].buttons], ['right', 2]);
  });
});

suite('checkPoint', () => {
  const viewport = { width: 1440, height: 902 };
  test('inside is fine; outside, negative and non-finite are rejected with the window size and the coordinate rule', () => {
    checkPoint({ x: 0, y: 0 }, viewport);
    checkPoint({ x: 1439, y: 901 }, viewport);
    for (const point of [{ x: 1440, y: 10 }, { x: 10, y: 902 }, { x: -1, y: 5 }, { x: Number.NaN, y: 5 }]) {
      assert.throws(() => checkPoint(point, viewport), (error: unknown) => error instanceof ScreenError && /1440x902/.test(error.message) && /origin \+/.test(error.message));
    }
  });
});

suite('clickRef', () => {
  const entry = { backendNodeId: 77, role: 'button', name: 'Allow' };

  test('clicks the center of the first quad that has an area, after scrolling it into view', async () => {
    const cdp = new FakeCdp()
      .onTarget('w', 'DOM.scrollIntoViewIfNeeded', () => ({}))
      .onTarget('w', 'DOM.getContentQuads', () => ({ quads: [[5, 5, 5, 5, 5, 5, 5, 5], [100, 200, 140, 200, 140, 220, 100, 220]] }))
      .onTarget('w', 'Input.dispatchMouseEvent', () => ({}));
    const point = await clickRef(await cdp.attach('w'), 'w4', entry);
    assert.deepStrictEqual(point, { x: 120, y: 210 });
    assert.deepStrictEqual(cdp.callsOf('DOM.getContentQuads')[0].params, { backendNodeId: 77 });
    const events = cdp.callsOf('Input.dispatchMouseEvent').map((call) => call.params!);
    assert.deepStrictEqual(events.map((event) => event.type), ['mouseMoved', 'mousePressed', 'mouseReleased']);
    assert.deepStrictEqual([events[1].x, events[1].y], [120, 210]);
    assert.deepStrictEqual(cdp.calls[0].method, 'DOM.scrollIntoViewIfNeeded');
  });

  test('a CDP "Could not find node" error and an empty quad list are stale-ref, and nothing is clicked', async () => {
    const gone = new FakeCdp()
      .onTarget('w', 'DOM.scrollIntoViewIfNeeded', () => {
        throw new CdpError('DOM.scrollIntoViewIfNeeded', -32000, 'Could not find node with given id');
      })
      .onTarget('w', 'DOM.getContentQuads', () => {
        throw new CdpError('DOM.getContentQuads', -32000, 'Could not find node with given id');
      });
    await assert.rejects(clickRef(await gone.attach('w'), 'w4', entry), (error: unknown) => error instanceof ScreenError && error.code === 'stale-ref' && /w4/.test(error.message) && /screen\.snapshot\(\)/.test(error.message));
    const empty = new FakeCdp().onTarget('w', 'DOM.scrollIntoViewIfNeeded', () => ({})).onTarget('w', 'DOM.getContentQuads', () => ({ quads: [] }));
    await assert.rejects(clickRef(await empty.attach('w'), 'w4', entry), (error: unknown) => error instanceof ScreenError && error.code === 'stale-ref');
    assert.strictEqual(gone.callsOf('Input.dispatchMouseEvent').length + empty.callsOf('Input.dispatchMouseEvent').length, 0);
  });
});

suite('insertText', () => {
  test('one Input.insertText; submit adds Enter', async () => {
    const cdp = new FakeCdp().onTarget('w', 'Input.insertText', () => ({})).onTarget('w', 'Input.dispatchKeyEvent', () => ({}));
    const session = await cdp.attach('w');
    await insertText(session, 'hello', false);
    assert.deepStrictEqual(cdp.callsOf('Input.insertText').map((call) => call.params), [{ text: 'hello' }]);
    assert.strictEqual(cdp.callsOf('Input.dispatchKeyEvent').length, 0);
    await insertText(session, 'again', true);
    assert.strictEqual(cdp.callsOf('Input.insertText').length, 2);
    assert.deepStrictEqual(cdp.callsOf('Input.dispatchKeyEvent').map((call) => call.params?.type), ['keyDown', 'keyUp']);
  });

  test('empty and over-long text are rejected before anything is sent, and the text is not echoed in the error', async () => {
    const cdp = new FakeCdp().onTarget('w', 'Input.insertText', () => ({}));
    const session = await cdp.attach('w');
    await assert.rejects(insertText(session, '', false), /1 to 10000 characters/);
    const secret = 's3cr3t-'.repeat(2000);
    await assert.rejects(insertText(session, secret, false), (error: Error) => error.message.includes(String(secret.length)) && !error.message.includes('s3cr3t'));
    assert.ok(secret.length > MAX_TYPED_CHARS);
    assert.strictEqual(cdp.callsOf('Input.insertText').length, 0);
  });
});
