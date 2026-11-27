import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { isEvent, isRequest, isResponse } from '../../bridge/protocol';

const base = { channel: 'board', v: 1 };

suite('protocol', () => {
  test('isRequest accepts only a full envelope', () => {
    assert.ok(isRequest({ ...base, id: 1, method: 'hello' }));
    assert.ok(!isRequest({ ...base, id: 1.5, method: 'hello' }));
    assert.ok(!isRequest({ ...base, id: '1', method: 'hello' }));
    assert.ok(!isRequest({ ...base, id: 1 }));
    assert.ok(!isRequest({ channel: 'other', v: 1, id: 1, method: 'x' }));
    assert.ok(!isRequest({ ...base, v: 2, id: 1, method: 'x' }));
    assert.ok(!isRequest(null));
    assert.ok(!isRequest('board'));
    assert.ok(!isRequest(undefined));
  });

  test('isResponse and isEvent', () => {
    assert.ok(isResponse({ ...base, id: 3, result: {} }));
    assert.ok(!isResponse({ ...base, id: 3, method: 'x' }));
    assert.ok(isEvent({ ...base, event: 'theme' }));
    assert.ok(!isEvent({ ...base, event: 'theme', id: 1 }));
    assert.ok(!isEvent({ ...base }));
  });

  test('shared pure modules and the webview do not import vscode or Persephone names', () => {
    const root = path.resolve(__dirname, '../../../src');
    for (const file of ['bridge/protocol.ts', 'bridge/jsonLimits.ts']) {
      assert.ok(!/from 'vscode'/.test(fs.readFileSync(path.join(root, file), 'utf8')), `${file} imports vscode`);
    }
    for (const dir of ['bridge', 'webview']) {
      for (const name of fs.readdirSync(path.join(root, dir))) {
        const text = fs.readFileSync(path.join(root, dir, name), 'utf8');
        assert.ok(!/window\.persephone|--p-/.test(text), `${dir}/${name} mentions Persephone globals`);
      }
    }
  });
});
