import * as assert from 'assert';
import { splitImage } from '../../agent/resultImage';

const PNG = Buffer.from([1, 2, 3, 4, 5]);

suite('resultImage', () => {
  test('a top-level image record is split into metadata and bytes', () => {
    const split = splitImage({ path: 'x', result: { type: 'image', data: PNG.toString('base64'), mimeType: 'image/png', path: 'p' } });
    assert.ok(split);
    assert.deepStrictEqual(Array.from(split.bytes), [1, 2, 3, 4, 5]);
    assert.strictEqual(split.mimeType, 'image/png');
    assert.deepStrictEqual(split.metadata, { type: 'image', mimeType: 'image/png', path: 'p' });
  });

  test('malformed, nested, error and non-image values are not images', () => {
    const png = PNG.toString('base64');
    assert.strictEqual(splitImage({ path: 'x', result: { type: 'image', data: '', mimeType: 'image/png' } }), undefined);
    assert.strictEqual(splitImage({ path: 'x', result: { type: 'image', data: png, mimeType: 'text/plain' } }), undefined);
    assert.strictEqual(splitImage({ path: 'x', result: { type: 'image', data: 5, mimeType: 'image/png' } }), undefined);
    assert.strictEqual(splitImage({ path: 'x', result: { type: 'other', data: png, mimeType: 'image/png' } }), undefined);
    assert.strictEqual(splitImage({ path: 'x', result: [{ type: 'image', data: png, mimeType: 'image/png' }] }), undefined);
    assert.strictEqual(splitImage({ path: 'x', result: 'text' }), undefined);
    assert.strictEqual(splitImage({ path: 'x', error: 'bad', result: { type: 'image', data: png, mimeType: 'image/png' } }), undefined);
  });
});
