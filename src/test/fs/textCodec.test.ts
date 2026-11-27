import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { assertWellFormed, decodeText, encodeText } from '../../fs/textCodec';

const bytes = (...values: number[]) => Uint8Array.from(values);

function code(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof BridgeFailure);
    return error.code;
  }
  return 'ok';
}

suite('textCodec', () => {
  test('plain text, empty file, line breaks kept as stored', () => {
    assert.deepStrictEqual(decodeText(new TextEncoder().encode('a\r\nb\nc')), { text: 'a\r\nb\nc', bom: false });
    assert.deepStrictEqual(decodeText(new Uint8Array()), { text: '', bom: false });
  });

  test('BOM is stripped and reported', () => {
    assert.deepStrictEqual(decodeText(bytes(0xef, 0xbb, 0xbf, 0x68, 0x69)), { text: 'hi', bom: true });
  });

  test('invalid UTF-8, NUL bytes and UTF-16 are not-text', () => {
    assert.strictEqual(code(() => decodeText(bytes(0xff, 0xfe, 0x41))), 'not-text');
    assert.strictEqual(code(() => decodeText(bytes(0x61, 0x00, 0x62))), 'not-text');
    assert.strictEqual(code(() => decodeText(bytes(0xff, 0xfe, 0x68, 0x00, 0x69, 0x00))), 'not-text');
    assert.strictEqual(code(() => decodeText(bytes(0xc3, 0x28))), 'not-text');
  });

  test('lone surrogates are rejected, paired ones accepted', () => {
    assert.strictEqual(code(() => assertWellFormed('a\ud800b')), 'invalid-params');
    assert.strictEqual(code(() => assertWellFormed('\udc00')), 'invalid-params');
    assert.strictEqual(code(() => assertWellFormed('ok 😀 ünï')), 'ok');
  });

  test('round trip with and without BOM', () => {
    for (const bom of [false, true]) {
      const encoded = encodeText('héllo\r\nwörld ✓', { bom });
      assert.strictEqual(encoded[0] === 0xef, bom);
      assert.deepStrictEqual(decodeText(encoded), { text: 'héllo\r\nwörld ✓', bom });
    }
    assert.strictEqual(encodeText('', { bom: true }).length, 3);
  });
});
