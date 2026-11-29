import * as assert from 'assert';
import { MAX_IMAGE_BYTES } from '../../agent/resultImage';
import { PageCommandError } from '../../debug/pageCommandProtocol';
import * as protocol from '../../debug/pageShotProtocol';
import * as capture from '../../vision/screenshotCapture';

function invalid(raw: unknown): string | undefined {
  try {
    protocol.parseShotArgs(raw);
  } catch (error) {
    return error instanceof PageCommandError && error.code === 'invalid-params' ? error.message : `other:${String(error)}`;
  }
  return undefined;
}

suite('pageShotProtocol', () => {
  test('defaults', () => {
    assert.deepStrictEqual(protocol.parseShotArgs(undefined), { format: 'png', maxEdge: 1568 });
    assert.deepStrictEqual(protocol.parseShotArgs({}), { format: 'png', maxEdge: 1568 });
    assert.deepStrictEqual(protocol.parseShotArgs({ target: '#a', format: 'jpeg', quality: 70, maxEdge: 800 }), { target: '#a', format: 'jpeg', quality: 70, maxEdge: 800 });
    assert.deepStrictEqual(protocol.parseShotArgs({ fullPage: true }), { fullPage: true, format: 'png', maxEdge: 1568 });
  });

  test('bounds and rejections', () => {
    assert.ok(invalid({ maxEdge: 255 })?.includes('maxEdge'));
    assert.ok(invalid({ maxEdge: 4097 })?.includes('maxEdge'));
    assert.ok(invalid({ maxEdge: 300.5 })?.includes('maxEdge'));
    assert.strictEqual(invalid({ maxEdge: 256 }), undefined);
    assert.strictEqual(invalid({ maxEdge: 4096 }), undefined);
    assert.ok(invalid({ format: 'jpeg', quality: 0 })?.includes('quality'));
    assert.ok(invalid({ format: 'jpeg', quality: 101 })?.includes('quality'));
    assert.ok(invalid({ quality: 50 })?.includes('"jpeg" only'));
    assert.ok(invalid({ format: 'png', quality: 50 })?.includes('"jpeg" only'));
    assert.ok(invalid({ format: 'gif' })?.includes('format'));
    assert.ok(invalid({ target: '#a', fullPage: true })?.includes('cannot be combined'));
    assert.strictEqual(invalid({ target: '#a', fullPage: false }), undefined);
    assert.ok(invalid({ target: '' })?.includes('target'));
    assert.ok(invalid({ target: 5 })?.includes('target'));
    assert.ok(invalid({ fullPage: 'yes' })?.includes('fullPage'));
    assert.ok(invalid({ page: 'p1' })?.includes('unknown option "page"'));
    assert.ok(invalid([])?.includes('object'));
  });

  test('the duplicated caps equal the vision caps', () => {
    assert.strictEqual(protocol.SHOT_DEFAULT_MAX_EDGE, capture.DEFAULT_MAX_EDGE);
    assert.strictEqual(protocol.SHOT_MIN_MAX_EDGE, capture.MIN_MAX_EDGE);
    assert.strictEqual(protocol.SHOT_MAX_MAX_EDGE, capture.MAX_MAX_EDGE);
    assert.strictEqual(protocol.SHOT_DEFAULT_JPEG_QUALITY, capture.DEFAULT_JPEG_QUALITY);
    assert.strictEqual(protocol.SHOT_SOFT_LIMIT_BYTES, capture.SOFT_LIMIT_BYTES);
    assert.strictEqual(protocol.SHOT_HARD_LIMIT_BYTES, capture.HARD_LIMIT_BYTES);
    assert.strictEqual(protocol.SHOT_MAX_HALVINGS, capture.MAX_HALVINGS);
    assert.strictEqual(protocol.SHOT_MAX_ANSWER_BYTES, MAX_IMAGE_BYTES);
  });
});
