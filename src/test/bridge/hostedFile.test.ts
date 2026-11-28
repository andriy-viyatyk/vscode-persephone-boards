import * as assert from 'assert';
import { hostedFilePath } from '../../bridge/hostedFile';

suite('hostedFilePath', () => {
  test('a file: document has its fsPath', () => {
    assert.strictEqual(hostedFilePath({ scheme: 'file', fsPath: '/work/a.txt' }), '/work/a.txt');
    assert.strictEqual(hostedFilePath({ scheme: 'file', fsPath: 'c:\\work\\a.txt' }), 'c:\\work\\a.txt');
  });

  test('untitled and remote or virtual documents have none', () => {
    assert.strictEqual(hostedFilePath({ scheme: 'untitled', fsPath: 'Untitled-1' }), undefined);
    assert.strictEqual(hostedFilePath({ scheme: 'vscode-remote', fsPath: '/home/a.txt' }), undefined);
    assert.strictEqual(hostedFilePath({ scheme: 'file', fsPath: '' }), undefined);
  });
});
