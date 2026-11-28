import * as assert from 'assert';
import { dataPartLine } from '../../chatTool/toolPartLines';

suite('toolPartLines', () => {
  test('image part is saved and described', () => {
    const saved: string[] = [];
    const line = dataPartLine({ mimeType: 'image/png', data: new Uint8Array(3) }, (bytes, mime) => {
      saved.push(`${mime}:${bytes.length}`);
      return '/tmp/a.png';
    });
    assert.strictEqual(line, '[image image/png, 3 bytes, saved to /tmp/a.png]');
    assert.deepStrictEqual(saved, ['image/png:3']);
  });

  test('other data part is described without saving', () => {
    const line = dataPartLine({ mimeType: 'application/json', data: new Uint8Array(2) }, () => {
      throw new Error('must not save');
    });
    assert.strictEqual(line, '[data application/json, 2 bytes]');
  });
});
