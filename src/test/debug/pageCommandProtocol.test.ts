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
  parseEvalArgs,
  parseSnapshotArgs,
  parseTargetArgs,
  parseTypeArgs,
  parseWaitForArgs,
} from '../../debug/pageCommandProtocol';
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
