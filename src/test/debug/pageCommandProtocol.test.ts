import * as assert from 'assert';
import {
  EVAL_RESULT_MAX,
  HOST_TIMEOUT_MARGIN_MS,
  PageCommandError,
  REF_PATTERN,
  SNAPSHOT_MAX_DEPTH,
  SNAPSHOT_MAX_LENGTH,
  WAIT_DEFAULT_MS,
  WAIT_MAX_MS,
  parseCheckArgs,
  parseClickArgs,
  parseEvalArgs,
  parsePressKeyArgs,
  parseSelectArgs,
  parseSnapshotArgs,
  parseTargetArgs,
  parseTypeArgs,
  parseWaitForArgs,
} from '../../debug/pageCommandProtocol';
import { parseKeyChord } from '../../debug/pageKeyTable';
import { DEFAULT_REQUEST_TIMEOUT_MS } from '../../debug/debugRequests';

function invalid(fn: () => unknown): boolean {
  try {
    fn();
  } catch (error) {
    return error instanceof PageCommandError && error.code === 'invalid-params';
  }
  return false;
}

suite('pageCommandProtocol', () => {
  test('REF_PATTERN', () => {
    assert.ok(REF_PATTERN.test('e1') && REF_PATTERN.test('e300') && REF_PATTERN.test('e999999'));
    assert.ok(!REF_PATTERN.test('e0') && !REF_PATTERN.test('e') && !REF_PATTERN.test('ex') && !REF_PATTERN.test(' e1') && !REF_PATTERN.test('e1000000'));
  });

  test('snapshot args: defaults, clamping, wrong types', () => {
    assert.deepStrictEqual(parseSnapshotArgs(undefined), { maxDepth: 12, maxLength: 8000 });
    assert.deepStrictEqual(parseSnapshotArgs({ selector: '', maxDepth: 999, maxLength: 1e9 }), { maxDepth: SNAPSHOT_MAX_DEPTH, maxLength: SNAPSHOT_MAX_LENGTH });
    assert.deepStrictEqual(parseSnapshotArgs({ selector: '#a', maxDepth: 0, maxLength: 5 }), { selector: '#a', maxDepth: 1, maxLength: 200 });
    assert.ok(invalid(() => parseSnapshotArgs({ selector: 5 })));
    assert.ok(invalid(() => parseSnapshotArgs({ maxDepth: '3' })));
    assert.ok(invalid(() => parseSnapshotArgs([])));
    assert.ok(invalid(() => parseSnapshotArgs('x')));
  });

  test('target and type args', () => {
    assert.deepStrictEqual(parseTargetArgs({ target: 'e3' }), { target: 'e3' });
    assert.ok(invalid(() => parseTargetArgs({ target: '' })));
    assert.ok(invalid(() => parseTargetArgs({})));
    assert.deepStrictEqual(parseTypeArgs({ target: '#i', text: '' }), { target: '#i', text: '', submit: false, clear: true });
    assert.deepStrictEqual(parseTypeArgs({ target: '#i', text: 'x', submit: true, clear: false }), { target: '#i', text: 'x', submit: true, clear: false });
    assert.ok(invalid(() => parseTypeArgs({ target: '#i' })));
    assert.ok(invalid(() => parseTypeArgs({ target: '#i', text: 'x', submit: 'yes' })));
  });

  test('waitFor and eval args', () => {
    assert.deepStrictEqual(parseWaitForArgs({ text: 'a' }), { text: 'a', gone: false, timeoutMs: WAIT_DEFAULT_MS });
    assert.strictEqual(parseWaitForArgs({ selector: '.x', gone: true, timeoutMs: 1e9 }).timeoutMs, WAIT_MAX_MS);
    assert.ok(invalid(() => parseWaitForArgs({})));
    assert.ok(invalid(() => parseWaitForArgs({ text: '' })));
    assert.ok(invalid(() => parseWaitForArgs({ text: 'a', timeoutMs: NaN })));
    assert.deepStrictEqual(parseEvalArgs({ code: '1' }), { code: '1', timeoutMs: 5000 });
    assert.strictEqual(parseEvalArgs({ code: '1', timeoutMs: 40_000 }).timeoutMs, WAIT_MAX_MS);
    assert.ok(invalid(() => parseEvalArgs({ code: '' })));
    assert.ok(invalid(() => parseEvalArgs({})));
  });

  test('timeout rule: every page-side timeout is below its host timeout', () => {
    assert.ok(WAIT_MAX_MS + HOST_TIMEOUT_MARGIN_MS > WAIT_MAX_MS);
    assert.strictEqual(HOST_TIMEOUT_MARGIN_MS, 2000);
    assert.strictEqual(DEFAULT_REQUEST_TIMEOUT_MS, 10_000);
    assert.ok(EVAL_RESULT_MAX < 60_000, 'far under the chat result cap');
  });
});

suite('pageCommandProtocol: US-071 actions', () => {
  test('parseClickArgs: a plain click is exactly { target }; options are validated', () => {
    assert.deepStrictEqual(parseClickArgs({ target: 'e1' }), { target: 'e1' });
    assert.deepStrictEqual(parseClickArgs({ target: '#a', button: 'right', clickCount: 2, modifiers: ['Shift', 'Shift', 'Alt'], force: true }), {
      target: '#a',
      button: 'right',
      clickCount: 2,
      modifiers: ['Shift', 'Alt'],
      force: true,
    });
    assert.deepStrictEqual(parseClickArgs({ target: '#a', modifiers: [] }), { target: '#a' });
    for (const bad of [{}, { target: 'a', button: 'back' }, { target: 'a', clickCount: 0 }, { target: 'a', clickCount: 4 }, { target: 'a', clickCount: 1.5 }, { target: 'a', modifiers: 'Shift' }, { target: 'a', modifiers: ['Hyper'] }, { target: 'a', force: 'yes' }]) {
      assert.ok(invalid(() => parseClickArgs(bad)), JSON.stringify(bad));
    }
  });

  test('parsePressKeyArgs, parseSelectArgs, parseCheckArgs', () => {
    assert.deepStrictEqual(parsePressKeyArgs({ key: 'Enter' }), { key: 'Enter' });
    assert.deepStrictEqual(parsePressKeyArgs({ key: 'Tab', target: '#x' }), { key: 'Tab', target: '#x' });
    assert.ok(invalid(() => parsePressKeyArgs({})));
    assert.deepStrictEqual(parseSelectArgs({ target: '#c', values: 'Red' }), { target: '#c', values: ['Red'] });
    assert.deepStrictEqual(parseSelectArgs({ target: '#c', values: ['a', ''] }), { target: '#c', values: ['a', ''] });
    for (const bad of [{ target: '#c' }, { target: '#c', values: [] }, { target: '#c', values: [1] }, { target: '#c', values: Array.from({ length: 51 }, () => 'x') }, { values: 'a' }]) {
      assert.ok(invalid(() => parseSelectArgs(bad)), JSON.stringify(bad));
    }
    assert.deepStrictEqual(parseCheckArgs({ target: 'e2' }, 'uncheck'), { target: 'e2' });
    assert.ok(invalid(() => parseCheckArgs({}, 'check')));
  });

  test('parseWaitForArgs: state, textGone and timeout spellings', () => {
    assert.deepStrictEqual(parseWaitForArgs({ selector: '#a' }), { selector: '#a', gone: false, timeoutMs: WAIT_DEFAULT_MS });
    assert.deepStrictEqual(parseWaitForArgs({ selector: '#a', state: 'detached', timeout: 900 }), { selector: '#a', gone: false, state: 'detached', timeoutMs: 900 });
    assert.deepStrictEqual(parseWaitForArgs({ textGone: 'Saving' }), { text: 'Saving', gone: true, timeoutMs: WAIT_DEFAULT_MS });
    assert.deepStrictEqual(parseWaitForArgs({ selector: '#a', timeout: 500, timeoutMs: 500 }).timeoutMs, 500);
    for (const bad of [
      { text: 'x', state: 'visible' },
      { selector: '#a', state: 'gone' },
      { selector: '#a', state: 'hidden', gone: true },
      { text: 'a', textGone: 'b' },
      { textGone: 'b', gone: false },
      { selector: '#a', timeout: 500, timeoutMs: 600 },
      { time: 100 },
      { selector: '#a', time: 100 },
    ]) {
      assert.ok(invalid(() => parseWaitForArgs(bad)), JSON.stringify(bad));
    }
  });

  test('parseKeyChord: chords, aliases, plus keys, refusals', () => {
    const chord = (text: string) => {
      const parsed = parseKeyChord(text);
      return { modifiers: parsed.modifiers, key: parsed.main.key, code: parsed.main.code, keyCode: parsed.main.keyCode, shift: parsed.shift };
    };
    assert.deepStrictEqual(chord('Enter'), { modifiers: [], key: 'Enter', code: 'Enter', keyCode: 13, shift: false });
    assert.deepStrictEqual(chord('Ctrl+Shift+a'), { modifiers: ['Control', 'Shift'], key: 'A', code: 'KeyA', keyCode: 65, shift: true });
    assert.deepStrictEqual(chord('Cmd+s').modifiers, ['Meta']);
    assert.deepStrictEqual(chord('A'), { modifiers: [], key: 'A', code: 'KeyA', keyCode: 65, shift: true });
    assert.deepStrictEqual(chord('Control++'), { modifiers: ['Control'], key: '+', code: 'Equal', keyCode: 187, shift: false });
    assert.strictEqual(chord('+').key, '+');
    assert.strictEqual(chord('Space').key, ' ');
    assert.strictEqual(chord(' ').code, 'Space');
    assert.strictEqual(chord('escape').key, 'Escape');
    assert.strictEqual(chord('F12').keyCode, 123);
    assert.strictEqual(chord('Shift+Tab').shift, true);
    for (const bad of ['', 'Controll+A', 'Entr', 'Control+', 'Control+Entr', 'Ctrl+Alt+Ä', 'a+b', 'Control+Shift+']) {
      assert.ok(invalid(() => parseKeyChord(bad)), bad);
    }
  });
});
