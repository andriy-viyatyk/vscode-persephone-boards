import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { BOARD_FEATURES, BRIDGE_API_VERSION, BRIDGE_CHANNEL, isBoardFeature, isEvent, isRequest, isResponse } from '../../bridge/protocol';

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

  test('version 0.4.0 registers the settings, fs and execute features', () => {
    assert.strictEqual(BRIDGE_API_VERSION, '0.4.0');
    assert.strictEqual(BRIDGE_CHANNEL, 'board'); // the debug channel is a separate one (US-027)
    assert.ok(isBoardFeature('settings'));
    assert.ok(isBoardFeature('fs'));
    assert.ok(isBoardFeature('execute'));
    assert.ok(isBoardFeature('network'));
    assert.deepStrictEqual([...BOARD_FEATURES], ['state', 'theme', 'settings', 'document', 'fs', 'execute', 'network']);
  });

  test('the pure fs modules do not import vscode', () => {
    const root = path.resolve(__dirname, '../../../src/fs');
    const adapters = ['boardFs.ts', 'fsWatchRegistry.ts', 'workspaceRoots.ts'];
    for (const name of fs.readdirSync(root)) {
      const text = fs.readFileSync(path.join(root, name), 'utf8');
      assert.strictEqual(/from 'vscode'/.test(text), adapters.includes(name), `fs/${name}`);
    }
    assert.ok(!/from 'vscode'/.test(fs.readFileSync(path.resolve(root, '../bridge/fsMethods.ts'), 'utf8')));
  });

  test('the execute modules do not import vscode', () => {
    const root = path.resolve(__dirname, '../../../src/execute');
    for (const name of fs.readdirSync(root)) {
      assert.ok(!/from 'vscode'/.test(fs.readFileSync(path.join(root, name), 'utf8')), `execute/${name}`);
    }
    assert.ok(!/from 'vscode'/.test(fs.readFileSync(path.resolve(root, '../bridge/executeMethods.ts'), 'utf8')));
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
